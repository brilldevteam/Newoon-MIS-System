const assert = require('node:assert/strict');
const { parseDocumentText, sanitizeCompanyFields } = require('../dist/compliance-clients/document-text-parser');
const { normalizeAiResult } = require('../dist/compliance-clients/document-reader.service');
const { parseIdCardText } = require('../dist/common/id-card-text');
const { identityReading } = require('../dist/common/identity-reading');

// Synthetic cases from the testing report. No client documents, network or database access.
const company = parseDocumentText('CR_EXTRACT_EN', [
  'Company name: Example Energy Stamp of Entity: -',
  'Legal form: A Limited Liability Capital: US Dollar 1,000,000',
  'Registered office address: Contact Number',
  'Share capital: , not the issued/paid share capital..',
  'Date of incorporation: 02/12/2020'
].join('\n')).company;
assert.equal(company.legalName, 'Example Energy');
assert.equal(company.legalForm, 'A Limited Liability');
assert.equal(company.dateOfIncorporation, '2020-12-02');
assert.equal(company.registeredOfficeAddress, undefined);
assert.equal(company.shareCapital, 'US Dollar 1,000,000', 'Read the actual capital instead of the disclaimer');
assert.equal(sanitizeCompanyFields({ shareCapital: 'USD 1,000,000' }).shareCapital, 'USD 1,000,000');

const tax = parseDocumentText('TAX_CARD', 'Tax Number: T123456\nExpiry: 02/12/2028').company;
assert.equal(tax.taxIdentificationNo, 'T123456');
assert.equal(tax.taxExpiryDate, '2028-12-02');
assert.equal(tax.commercialRegistrationNo, undefined);
const card = parseDocumentText('COMPUTER_CARD', 'Establishment ID: 12-3456\nExpiry: 02/12/2029').company;
assert.equal(card.computerCardNo, '12-3456');
assert.equal(card.computerCardExpiryDate, '2029-12-02');
const license = parseDocumentText('COMMERCIAL_LICENSE', 'Commercial License Number: L12345\nExpiry: 02/12/2027').company;
assert.equal(license.commercialLicenseNo, 'L12345');
assert.equal(license.commercialLicenseExpiryDate, '2027-12-02');

const ai = normalizeAiResult({ company: { legalName: 'Example Stamp of Entity: -', shareCapital: 'not the issued capital', unexpected: 'ignored', taxExpiryDate: '02/12/2028' }, document: {}, people: [] });
assert.equal(ai.company.legalName, 'Example');
assert.equal(ai.company.shareCapital, undefined);
assert.equal(ai.company.unexpected, undefined);
assert.equal(ai.company.taxExpiryDate, '2028-12-02');
const labelledCard = parseIdCardText('ID.No: 29000000001\nName: SAMPLE PERSON\nPassport Number: Z 7751234\nPassport Expiry: 07/01/2034');
assert.equal(labelledCard.passportNumber, 'Z7751234', 'Separated passport prefix is retained');
assert.equal(labelledCard.passportExpiry, '2034-01-07');
const mrz = { format: 'TD3', documentType: 'P', documentNumber: 'Z7751234', documentNumberCheck: 'OK', expiryDate: '2034-01-07', expiryValid: true, dateOfBirth: '1977-06-02', givenNames: 'SAMPLE C', surname: 'PERSON', nationality: 'IND', issuingCountry: 'IND', lines: [] };
const corroborated = parseIdCardText('Surname: PERSON\nGiven Names: SAMPLE\nPassport Number: Z7751234');
assert.equal(parseIdCardText('Surname\nPERSON\nGiven Name(s)\nSAMPLE\nPassport Number: Z7751234').fullName, 'SAMPLE PERSON', 'Passport name labels may sit above their values');
assert.equal(identityReading(mrz, 'PASSPORT', corroborated).nameOnDocument, 'SAMPLE PERSON', 'Printed labels corroborate removal of an OCR filler initial');
assert.equal(identityReading(mrz, 'PASSPORT', { ...corroborated, fullName: 'SAMPLE C PERSON' }).nameOnDocument, 'SAMPLE C PERSON', 'An actual printed initial stays');
assert.equal(identityReading(mrz, 'PASSPORT').nameOnDocument, 'SAMPLE C PERSON', 'Without printed evidence no name is invented');
const layout = [
  [{ x: 10, text: 'Company name:' }, { x: 190, text: 'Example Energy' }, { x: 420, text: 'Stamp of Entity:' }],
  [{ x: 190, text: 'Overseas Trading LLC' }],
  [{ x: 10, text: 'Date of Incorporation:' }], [{ x: 10, text: '02/12/2020' }],
  [{ x: 10, text: 'Registered Office Address:' }, { x: 420, text: 'Contact Number:' }],
  [{ x: 10, text: 'Office 12, Tower 1' }, { x: 420, text: '+974 55550000' }],
  [{ x: 10, text: 'Doha, Qatar' }], [{ x: 10, text: 'Shareholders' }],
  [{ x: 10, text: 'Name' }, { x: 190, text: 'Passport Number' }]
];
const positioned = parseDocumentText('CR_EXTRACT_EN', '', layout).company;
assert.equal(positioned.legalName, 'Example Energy Overseas Trading LLC');
assert.equal(positioned.dateOfIncorporation, '2020-12-02');
assert.equal(positioned.registeredOfficeAddress, 'Office 12, Tower 1 Doha, Qatar');
console.log('Enquiry extraction regressions passed: field boundaries, dates, document types and AI output sanitation.');
