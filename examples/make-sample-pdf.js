// Generates examples/sample.pdf: a tiny 3-page PDF with one FlateDecode
// page and two uncompressed pages, so the built-in extractor can be tried
// end to end. Run: node examples/make-sample-pdf.js
const { writeFileSync } = require("node:fs");
const { deflateSync } = require("node:zlib");
const { join } = require("node:path");

const pageTexts = [
  ["Field Guide to Garden Birds", "Robins sing at dawn and defend small territories.", "Sparrows gather in noisy flocks near hedges."],
  ["Feeding Birds in Winter", "Sunflower seeds give winter birds the most energy.", "Fresh water matters as much as food in freezing weather."],
  ["Nesting Season", "Most garden birds nest between March and July.", "Leave nesting hedges untrimmed until chicks have flown."],
];

function contentStream(lines) {
  const ops = ["BT /F1 14 Tf 56 760 Td"];
  lines.forEach((line, i) => {
    if (i > 0) ops.push("0 -24 Td");
    ops.push(`(${line.replace(/([()\\])/g, "\\$1")}) Tj`);
  });
  ops.push("ET");
  return ops.join("\n");
}

const objects = [];
const add = (body) => { objects.push(body); return objects.length; };

const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
const pageIds = [];
const contentIds = pageTexts.map((lines, i) => {
  const raw = contentStream(lines);
  if (i === 1) {
    const compressed = deflateSync(Buffer.from(raw, "latin1"));
    return add({ dict: `<< /Length ${compressed.length} /Filter /FlateDecode >>`, stream: compressed });
  }
  return add({ dict: `<< /Length ${Buffer.byteLength(raw)} >>`, stream: Buffer.from(raw, "latin1") });
});
const pagesId = objects.length + pageTexts.length + 1;
contentIds.forEach((contentId) => {
  pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`));
});
add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`);
const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

let pdf = "%PDF-1.4\n";
const offsets = [0];
objects.forEach((obj, i) => {
  offsets.push(Buffer.byteLength(pdf, "latin1"));
  if (typeof obj === "string") {
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  } else {
    pdf += `${i + 1} 0 obj\n${obj.dict}\nstream\n`;
    pdf = Buffer.concat([Buffer.from(pdf, "latin1"), obj.stream, Buffer.from("\nendstream\nendobj\n", "latin1")]).toString("latin1");
  }
});
const xrefStart = Buffer.byteLength(pdf, "latin1");
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
for (let i = 1; i <= objects.length; i++) {
  pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
}
pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

const out = join(__dirname, "sample.pdf");
writeFileSync(out, Buffer.from(pdf, "latin1"));
console.log(`Wrote ${out} (${Buffer.byteLength(pdf, "latin1")} bytes, ${pageTexts.length} pages)`);
