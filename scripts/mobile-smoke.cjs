const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium, webkit, devices } = require(process.env.PLAYWRIGHT_MODULE);
const { performance } = require("node:perf_hooks");

const base = "http://127.0.0.1:4173";
const profile = { id: "smoke-test-user", full_name: "Smoke Test", username: "smoke-test", role: "administrator", permissions: ["*"] };
const session = { access_token: "mock-test-token", refresh_token: "mock-test-refresh" };
const fixture = { summary: { totalWarehouses: 123, stockIn: 50, stockOut: 25, netBalance: 25, lowStock: 0 }, companyDistribution: [], recentMovements: [], creditComparison: [] };
const routesSource = fs.readFileSync(path.join(process.cwd(), "src/routes/AppRoutes.jsx"), "utf8");
const routes = [...new Set([...routesSource.matchAll(/<Route\s+path="([^"]+)"/g)].map(m => m[1]))]
  .filter(p => !p.startsWith("/") && !p.includes(":") && p !== "*")
  .map(p => "/" + p);

function mockData(p) {
  if (p === "/api/auth/login" || p === "/api/auth/refresh") return { session, profile };
  if (p === "/api/auth/me") return profile;
  if (p === "/api/dashboard") return fixture;
  if (p === "/api/reports") return { summary: {}, monthly: [], recentReceipts: [], recentTransferBills: [], topProducts: [] };
  if (p === "/api/debtors/analytics") return { totals: {}, monthly: {}, overdue: [] };
  if (p === "/api/settings") return { company: {}, profile };
  if (p === "/api/settings/access") return { profile, permissions: ["*"] };
  if (p === "/api/settings/users") return [];
  if (p.startsWith("/api/settings/")) return {};
  if (p.includes("china")) return { suppliers: [], purchases: [], payments: [], representatives: [], deliveries: [] };
  if (p.includes("profile-photos")) return {};
  return [];
}

async function waitForPreview() {
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(base)).ok) return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Production preview did not start");
}

async function checkBrowser(engine, name) {
  const browser = await engine.launch({ headless: true });
  const context = await browser.newContext({ ...devices["iPhone 13"], serviceWorkers: "block" });
  const apiRequests = [];
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));

  // Never connect to a real WMS, account, database or WhatsApp service.
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin === base && url.pathname.startsWith("/api/")) {
      apiRequests.push(url.pathname);
      const method = route.request().method();
      if (method !== "GET" && !["/api/auth/login", "/api/auth/refresh", "/api/auth/logout"].includes(url.pathname)) {
        return route.fulfill({ status: 405, json: { success: false, message: "Writes are disabled in this smoke test" } });
      }
      return route.fulfill({ json: { success: true, data: mockData(url.pathname), meta: { total: 0, unread: 0 } } });
    }
    if (url.origin === "https://api.open-meteo.com") {
      return route.fulfill({ json: { current: { weather_code: 61, temperature_2m: 12, is_day: 1 }, hourly: {}, daily: {} } });
    }
    if (url.origin !== base) return route.abort();
    return route.continue();
  });

  try {
    await page.goto(base + "/login", { waitUntil: "domcontentloaded" });
    await page.locator('input[placeholder*="admin"]').first().fill("smoke-test");
    await page.locator('input[type="password"]').first().fill("test-only-password");
    await page.locator('form button[type="submit"]').first().click();
    await page.waitForURL(base + "/");
    await page.locator("main .wms-dashboard-summary-grid").waitFor({ state: "visible", timeout: 15000 });
    await page.waitForFunction(() => document.querySelector(".wms-summary-card")?.textContent?.includes("123"), undefined, { timeout: 15000 });
    await page.waitForTimeout(1000);
    assert.deepEqual(errors, [], name + ": dashboard JS errors");
    assert.ok(!apiRequests.some(p => /^\/api\/(debtors|representatives)\/[^/]+$/.test(p)), "Dashboard must not prefetch individual debtor/representative records");
    const viewport = await page.evaluate(() => ({ inner: innerWidth, screen: screen.width }));
    assert.ok(Math.abs(viewport.inner - viewport.screen) <= 1, name + ": mobile viewport is not fitted");
    console.log(name + " PASS: mocked login, dashboard, mobile viewport, no bulk detail prefetch");

    for (const route of routes) {
      const started = performance.now();
      await page.goto(base + route, { waitUntil: "domcontentloaded" });
      await page.locator("main h1:visible, main h2:visible").first().waitFor({ state: "visible", timeout: 15000 });
      await page.waitForTimeout(200);
      assert.equal(new URL(page.url()).pathname, route, name + ": unexpected redirect");
      assert.deepEqual(errors, [], name + ": browser errors on " + route);
      console.log(name + " PASS: " + route + " (" + Math.round(performance.now() - started) + " ms in local mocked preview)");
    }
  } finally {
    await context.close();
    await browser.close();
  }
}

(async () => {
  await waitForPreview();
  await checkBrowser(chromium, "Chromium mobile");
  await checkBrowser(webkit, "WebKit mobile");
  console.log("PASS: " + (routes.length + 2) + " public/core routes in both mobile engines");
})().catch(error => { console.error(error); process.exitCode = 1; });
