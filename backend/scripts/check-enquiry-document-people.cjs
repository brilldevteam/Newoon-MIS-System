const assert = require('node:assert/strict');
const { documentPeopleRows } = require('../dist/enquiries/document-people');
const rows = documentPeopleRows([
  { id: 'a', files: ['a.pdf'], row: { fullName: 'Owner One', qidNumber: '20000000001', nationality: 'Qatar' }, positions: ['Shareholder', 'UBO', 'Director'] },
  { id: 'b', files: ['b.pdf'], row: { fullName: 'Ubo Only', passportNumber: 'SYN1' }, positions: ['UBO'] },
  { id: 'c', files: ['c.pdf'], row: { fullName: 'Contact Only' }, positions: ['Contact Person'] },
  { id: 'd', files: ['d.pdf'], row: {}, positions: ['Director'] }
]);
assert.equal(rows.shareholders.length, 1); assert.equal(rows.shareholders[0].isUbo, true);
assert.equal(rows.shareholders[0].identityNumber, 'QID: 20000000001');
assert.equal(rows.ubos.length, 1); assert.equal(rows.ubos[0].fullName, 'Ubo Only');
assert.equal(rows.management.length, 1); assert.equal(rows.management[0].position, 'Director');
assert.deepEqual(documentPeopleRows('nope'), { shareholders: [], ubos: [], management: [] });
const retained = documentPeopleRows([
  { partyType: 'ENTITY', row: { fullName: 'Corporate Example LLC', crNumber: 'CR12345', incorporationDate: '2020-12-02', country: 'Qatar', address: 'Doha', shareCapital: 'USD 1,000,000', taxNo: 'T12345', taxExpiryDate: '2028-12-02', computerCardNo: '17-1234', ownershipPercentage: '40' }, positions: ['Shareholder'] },
  { row: { fullName: 'Dual Passport Person', passportNumber: 'PRIMARY123', passportExpiry: '2030-01-01', additionalPassportNumber: 'SECOND987', additionalPassportExpiry: '2035-01-01', additionalPassportNationality: 'Nepal', email: 'person@example.invalid', telephone: '+97455551234' }, positions: ['Director'] }
]);
assert.equal(retained.shareholders[0].shareholderType, 'Corporate Entity');
assert.equal(retained.shareholders[0].identityNumber, 'CR12345');
assert.equal(retained.shareholders[0].dateOfBirth, '2020-12-02');
assert.equal(retained.shareholders[0].address, 'Doha');
assert.equal(retained.shareholders[0].taxExpiryDate, '2028-12-02');
assert.equal(retained.management[0].passportNumber, 'PRIMARY123');
assert.equal(retained.management[0].additionalPassportNumber, 'SECOND987');
assert.equal(retained.management[0].additionalPassportExpiry, '2035-01-01');
assert.equal(retained.management[0].email, 'person@example.invalid');
const { EnquiriesService } = require('../dist/enquiries/enquiries.service');
const service = new EnquiriesService({}, {});
const sectionA = service.enquirySectionA({ enquiryType: 'EXISTING_LEGAL_ENTITY', companyName: 'Synthetic Company', requestedServices: [] }, { companyProfile: { taxIdentificationNo: 'T12345', taxExpiryDate: '2028-12-02', computerCardNo: '17-1234', computerCardExpiryDate: '2029-12-02', commercialLicenseNo: 'LIC12345', commercialLicenseExpiryDate: '2030-12-02' } });
assert.equal(sectionA.taxExpiryDate, '2028-12-02');
assert.equal(sectionA.computerCardNo, '17-1234');
assert.equal(sectionA.commercialLicenseExpiryDate, '2030-12-02');
const sectionE = service.enquirySectionE({ keyContactName: 'Synthetic Contact' }, { keyContactAdditionalPassportNumber: 'SECOND987', keyContactAdditionalPassportExpiry: '2035-01-01' });
assert.equal(sectionE.additionalPassportNumber, 'SECOND987');
assert.equal(sectionE.additionalPassportExpiry, '2035-01-01');
console.log('Enquiry document people checks passed.');
