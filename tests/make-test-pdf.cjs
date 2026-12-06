// KAYTOM canlı test için geçerli (açılabilir) ama pad'lı büyük PDF üretir.
// %%EOF işaretinden sonra eklenen baytlar PDF görüntüleyicileri tarafından yok sayılır.
const fs = require('fs')
const path = require('path')
const target = path.join(__dirname, 'transfer', 'kaytom-test-doc-15mb.pdf')
const objects = []
function obj(id, body) {
  objects.push(`${id} 0 obj\n${body}\nendobj\n`)
}
obj(1, '<< /Type /Catalog /Pages 2 0 R >>')
obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>')
obj(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>')
obj(4, '<< /Length 90 >>\nstream\nBT\n/F1 20 Tf\n72 760 Td\n(KAYTOM - Buyuk PDF gonderim testi)\nET\nendstream')
obj(5, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
let pdf = '%PDF-1.4\n'
const offsets = []
for (const o of objects) {
  offsets.push(pdf.length)
  pdf += o
}
const xref = pdf.length
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
for (let i = 0; i < objects.length; i += 1) {
  pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n'
}
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
const base = Buffer.from(pdf, 'latin1')
const padLen = 15 * 1024 * 1024 - base.length
if (padLen > 0) {
  const out = Buffer.concat([base, Buffer.alloc(padLen)])
  fs.writeFileSync(target, out)
} else {
  fs.writeFileSync(target, base)
}
console.log('PDF:', target, Math.round(fs.statSync(target).size / 1024 / 1024) + ' MB')
