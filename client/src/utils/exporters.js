import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";



export function exportRowsToPdf({ title, columns, rows, filename = "report.pdf" }) {
  const pdf = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  pdf.setFontSize(18);
  pdf.text(title, 40, 40);
  autoTable(pdf, {
    startY: 60,
    head: [columns],
    body: rows,
    styles: { fontSize: 9, cellPadding: 5 },
    headStyles: { fillColor: [37, 99, 235] },
  });
  pdf.save(filename);
}
