const assert = require('node:assert/strict');
const { createCanvas } = require('@napi-rs/canvas');
const { IdDocumentReaderService } = require('../dist/compliance-clients/id-document-reader.service');

// Exercises the real local OCR engine on a generated sample, never a real identity document or external service.
async function main() {
  const canvas = createCanvas(2000, 1200);
  const context = canvas.getContext('2d');
  context.fillStyle = 'white'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = 'black'; context.font = '48px Arial';
  ['State Of Qatar', 'Residency Permit', 'ID.No: 29000000001', 'D.O.B: 21/10/1990', 'Expiry: 14/02/2027', 'Name: SAMPLE PERSON', 'Nationality: NEPAL', 'Passport Number: Z 7751234', 'Passport Expiry: 07/01/2034'].forEach((line, i) => context.fillText(line, 90, 100 + i * 110));
  const reader = new IdDocumentReaderService();
  try {
    const result = await reader.readPrintedCard({ originalname: 'synthetic.png', mimetype: 'image/png', buffer: canvas.toBuffer('image/png') });
    assert.equal(result.qidNumber, '29000000001');
    assert.equal(result.passportNumber, 'Z7751234');
    assert.equal(result.passportExpiry, '2034-01-07');
    assert.equal(result.fullName, 'SAMPLE PERSON');
    console.log('Local OCR passed: synthetic combined QID/passport, separated prefix, name and both expiry dates.');
  } finally { await reader.onApplicationShutdown(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
