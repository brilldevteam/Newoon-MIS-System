export const kycDocumentTypes = [
  'Commercial Registration / CR Extract',
  'Entity Card / Computer Card',
  'Certificate of Incorporation',
  'Articles of Association',
  'Company Profile',
  'QID / Passport copies',
  'CR of legal entity parties',
  'National address certificates',
  'Latest Audited Financial Statements',
  'Tax Card'
];

// The three kinds of Commercial Registration copy accepted on the enquiry Attachments step. The first keeps the original
// type name (the KYC checklist is keyed on it); the other two are extra copies kept with the enquiry.
export const crDocumentTypes = [
  'Commercial Registration / CR Extract',
  'Commercial Registration Extract (Arabic)',
  'Public CR (Public portal)'
];
export const crDocumentLabels: Record<string, string> = {
  'Commercial Registration / CR Extract': 'Commercial Registration Extract (English)'
};
// Everything the enquiry Attachments step offers: the KYC list plus the extra CR copies. Corporate shareholders are now
// added as entities on the Persons tab, so the separate "CR of legal entity parties" upload is not offered any more.
export const enquiryDocumentTypes = [...kycDocumentTypes.filter((type) => type !== 'CR of legal entity parties'), 'Commercial License', ...crDocumentTypes.slice(1)];
