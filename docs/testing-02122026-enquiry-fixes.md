# Enquiry Testing Report Resolution

Source: `Testing 02122026Inquary.docx`. Implementation review date: 6 December 2026.

The source contains 17 reported items. Its numbering skips item 10. The changes below are limited to enquiry attachments, extraction, the related profile fields, and preserving those values when preparing KYC. Existing KYC document templates and export layouts are unchanged.

## Item Checklist

| Report Item | Implementation | Verification |
| --- | --- | --- |
| 1. Company name contains Stamp of Entity | Stop at the adjacent label; read wrapped company names from their own PDF column. Apply the same sanitation to AI output. | Parser and QFC-layout regressions |
| 2. Incorporation date missing | Read registration/incorporation labels with values to the right or on the following line, including wrapped labels. | Positioned-text regression and existing QFC test |
| 3. Legal form includes capital | Stop the legal-form value before the neighboring capital label. Keep the actual legal-form wording rather than guessing a replacement. | Parser and AI sanitation tests |
| 4. Address missing or reads Contact Number | Read below colon-terminated address labels, keep the correct column, and stop before the next field/table. Reject a label-only address. | Wrapped-address and table-boundary tests |
| 5. Share capital is a disclaimer | Skip disclaimer matches and keep the actual numeric capital with its currency. | Parser regression |
| 6. Tax Card number and expiry | Send Tax Card uploads to the Tax Card reader, expose both fields for the company and entities, and retain them in KYC data. A dedicated card can replace an earlier extracted guess; manual edits remain protected. | Routing, parser, UI and KYC-handoff tests |
| 7. Financial year-end calendar | Use the existing date input/calendar for company and entity year-end fields. | Browser calendar-control check |
| 8. Commercial Licence attachment and expiry | Add Commercial License uploads and separate licence number/expiry fields to company/entity profiles. | Routing, parser, browser and handoff checks |
| 9. Computer Card number and expiry | Add dedicated number/expiry fields and use the Computer Card reader. | Routing, parser, browser and handoff checks |
| 11. View every attachment | Clickable filenames open pending local copies or the existing authenticated saved-file viewer. Available for company, individual, entity and additional uploads. | Desktop/mobile View-control and editor tests |
| 12. Company additional files appear under entities | Show additional company files only on the Company tab. Entities have their own additional-document slot, with files scoped to that entity. | Browser isolation assertions and saved-payload checks |
| 13. Extra letter in a passport name | Read printed Surname/Given Name(s), including values below their labels. Prefer a printed name when it corroborates the MRZ apart from one extra OCR initial. Preserve genuine printed initials and manually corrected names. | Corroborated-name, genuine-initial and manual-name regressions |
| 14. Missing passport prefix after QID | Retain separated prefixes such as `Z 7751234`. Read printed labels alongside MRZ so a QID can supply both IDs. A verified passport can repair a weaker numeric-only extraction; manual primary values are protected. | Real local OCR on a synthetic card, merge and browser tests |
| 15. Dual-citizen second passport | Show a separate Second passport upload, number, expiry and nationality. Preserve primary passport data, both copies and the second passport through draft restore and KYC data handoff. | Merge, round-trip, role-placement, handoff and browser tests |
| 16. Corporate shareholder extraction | Use the same corrected company parser for corporate shareholders, keep their profile separate from the applicant, and retain corporate type/CR/profile details during KYC preparation. | Parser, corporate-role and handoff tests |
| 17. Entity Arabic CR upload ignored | Remove the Arabic skip and pass the selected Arabic CR type through the normal company reader. It uses the tenant-configured AI reader when available; failure keeps the attachment and allows manual entry. | Reader-routing and browser upload/payload tests |
| 18. Contact email and phone not copied | Copy email/telephone when assigning or selecting the contact person. Later edits follow only while the contact still contains the previous copied value; independent manual contact edits stay intact. | Full-editor saved-payload and existing person-selector tests |

## Regression Commands

Run from the repository root after installing the declared dependencies:

```powershell
npm.cmd run build
node backend/scripts/check-enquiry-extraction-regressions.cjs
node backend/scripts/check-enquiry-extraction-ocr.cjs
node backend/scripts/check-document-fill.cjs
node backend/scripts/check-enquiry-document-people.cjs
node backend/scripts/check-legal-documents.cjs
node frontend/scripts/check-document-people.cjs
node frontend/scripts/check-attachment-people.cjs
node frontend/scripts/check-enquiry-contact.cjs
node frontend/scripts/check-attachment-view.cjs
node frontend/scripts/check-enquiry-testing-report-ui.cjs
node frontend/scripts/check-document-person-roles-ui.cjs
node frontend/scripts/check-enquiry-details-ui.cjs
```

Browser scripts require local Chrome or a `CHROMIUM_PATH` override. They use synthetic API responses, not the live database. OCR tests use a generated image, not client identity documents. Browser screenshots are written under the operating system temporary directory.

## Real Local Integration Check

An additional opt-in check exercises the real React enquiry editor against a temporary Nest server, real local PostgreSQL, authenticated API endpoints, actual upload storage, local OCR, and the existing KYC export engines:

```powershell
node --env-file=backend/.env backend/scripts/check-enquiry-local-e2e.cjs --run-local-qa
```

This script refuses non-local database hosts. It creates a unique QA tenant and account using an existing Company Admin role. It does not seed, reset, migrate or change existing accounts or access controls. Reminder scheduling and login OTP are disabled only within the temporary test process. No tenant AI credentials are configured and no real client document is sent to an external provider.

The generated fixtures include a CR, Tax Card, Computer Card, commercial licence, combined QID/passport card, primary passport, second passport, corporate-shareholder CR, an entity-only extra document and two company-only extra documents. Assertions cover:

- Actual login and eleven uploaded files, not mocked upload responses.
- Real PDF text extraction and identity-image OCR.
- Newly extracted passport/QID fields becoming visible automatically.
- Every uploaded file's authenticated View endpoint.
- Company/entity attachment isolation and primary/second passport preservation.
- Actual database save, browser reload, desktop/mobile layout and contact details.
- Enquiry submission, ready-for-KYC transition and real KYC conversion.
- Retained corporate/profile/second-passport data in saved KYC sections.
- Actual DOCX/PDF generation and downloads, plus rendering the first PDF page.
- Rejection of an invalid file claiming to be a PDF.

The test closes its temporary server/browser and deletes only its own QA tenant/account/database records and uploaded-file directories, including on failure. Generated dummy fixtures, screenshots and export evidence remain under `node_modules/.cache/enquiry-local-qa-*`; they are not committed to Git. Original client-scan and live AI-provider accuracy still require separate acceptance testing.

Result on 6 December 2026: PASS for the real local eleven-attachment journey, KYC conversion and DOCX/PDF generation/download/rendering. The backend/frontend build and focused parser, OCR, role-placement, saved-details, attachment-view and desktop/mobile regression checks also passed. The local journey additionally identified and fixed ID fields staying hidden after a combined QID/passport extraction, and a missing bundled-PDF-font configuration warning.

## Acceptance Checks

1. Open an enquiry and upload the CR, Tax Card, Computer Card and licence to their matching slots. Check values and expiry dates against the copies.
2. Add an individual, upload a QID containing passport details, then the passport. Check the prefix and both expiry dates.
3. Select Dual Citizenship Yes, upload the second passport and check that the primary number/expiry do not change. Save and reopen the draft.
4. Correct a name manually and upload another copy. Confirm the manual correction is retained.
5. Add a corporate shareholder and upload English/Arabic CR copies to its own card. Confirm the main company and other entities do not change.
6. Upload an additional company document, switch to Persons and confirm it is not shown as an entity document. Add an extra document to the entity and confirm its ownership stays separate after saving.
7. Assign/select the contact person and check email/mobile. Edit a copied value on the individual and confirm it follows; independently edit the contact and confirm it is not overwritten later.
8. Prepare KYC and check retained identity/profile values. Check the normal preview/download layout has not changed.

## Evidence Limits

The provided Word report contains screenshots of results, not the original CR, passport or QID files. Automated regressions reproduce the reported failure patterns using synthetic data. They do not certify the exact original scans or guarantee OCR accuracy on all photographs.

No letter or name is invented to match an expected result without supporting document text. An extra MRZ initial is corrected only with corroborating printed labels. Unreadable/ambiguous values remain manually editable.

Arabic-only scanned documents require working tenant-configured AI credentials; the local OCR fallback remains English. The Arabic attachment is no longer skipped or discarded. Provider quota/rate-limit failures still require account/billing remediation and cannot be fixed by fabricating extracted data.

No production data migration, external AI call with real client files, server deployment or Git push is performed by these checks. Existing incorrect saved values are not silently rewritten.
