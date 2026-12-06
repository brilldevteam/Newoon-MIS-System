const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { randomUUID, randomBytes } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcrypt');
const PDFDocument = require('pdfkit');
const { createCanvas } = require('@napi-rs/canvas');
const esbuild = require('esbuild');
const puppeteer = require('puppeteer-core');

// Opt-in integration test. Uses the real Nest API, local PostgreSQL, file storage and OCR.
// Creates a unique QA tenant/account, never seeds/resets existing records, and cleans up its own data.
// From repo root: node --env-file=backend/.env backend/scripts/check-enquiry-local-e2e.cjs --run-local-qa
async function main() {
  assert.ok(process.argv.includes('--run-local-qa'), 'Explicit --run-local-qa is required: this creates temporary local QA records.');
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Refusing a non-local database.');
  const root = path.resolve(__dirname, '../..');
  const qaRoot = path.join(root, 'node_modules', '.cache', `enquiry-local-qa-${randomUUID()}`);
  fs.mkdirSync(qaRoot, { recursive: true });
  process.env.COMPLIANCE_REMINDERS_ENABLED = 'false';
  process.env.LOGIN_OTP_ENABLED = 'false';
  process.env.LOGIN_OTP_DEV_LOG = 'false';
  process.env.ENQUIRY_UPLOAD_DIR = path.join(qaRoot, 'enquiry-uploads');
  process.env.UPLOAD_DIR = path.join(qaRoot, 'legal-uploads');
  process.env.TEMP = path.join(qaRoot, 'browser-temp');
  fs.mkdirSync(process.env.TEMP, { recursive: true });
  const prisma = new PrismaClient();
  let tenantId; let userId; let app; let browser; let qaHtml = '';
  try {
    await prisma.$queryRawUnsafe('SELECT 1');
    console.log('Local PostgreSQL reachable. Creating isolated QA tenant.');
    const role = await prisma.role.findUnique({ where: { name: 'COMPANY_ADMIN' } });
    assert.ok(role, 'An existing COMPANY_ADMIN role is required. This test does not change access-control configuration.');
    const tenant = await prisma.tenant.create({ data: { name: 'QA Enquiry Extraction Test', slug: `qa-enquiry-${randomUUID()}` } });
    tenantId = tenant.id;
    const password = randomBytes(24).toString('base64url');
    const user = await prisma.user.create({ data: { tenantId, firstName: 'Synthetic', lastName: 'QA', email: `qa-${randomUUID()}@example.invalid`, passwordHash: await bcrypt.hash(password, 10), roles: { create: { roleId: role.id } } } });
    userId = user.id;
    const { NestFactory } = require('@nestjs/core');
    const { ValidationPipe } = require('@nestjs/common');
    const { AppModule } = require('../dist/app.module');
    const { HttpExceptionFilter } = require('../dist/common/filters/http-exception.filter');
    app = await NestFactory.create(AppModule, { logger: ['error', 'warn'] });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new HttpExceptionFilter());
    app.use('/qa', (_request, response) => response.type('html').send(qaHtml));
    app.useStaticAssets(path.join(root, 'frontend/dist/assets'), { prefix: '/assets/' });
    app.useStaticAssets(path.join(root, 'frontend/public/brand'), { prefix: '/brand/' });
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    console.log(`Temporary API listening on ${base}.`);
    let token;
    async function api(endpoint, { method = 'GET', body, form, expected = 200 } = {}) {
      const response = await fetch(`${base}/api${endpoint}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: form || (body ? JSON.stringify(body) : undefined) });
      const data = await response.json();
      assert.equal(response.status, expected, `${method} ${endpoint}: ${JSON.stringify(data).slice(0, 400)}`);
      return data;
    }
    token = (await api('/auth/login', { method: 'POST', body: { email: user.email, password } })).accessToken;
    assert.ok(token, 'Actual local sign-in succeeds');
    console.log('Actual local sign-in passed.');
    const enquiry = await api('/enquiries', { method: 'POST', expected: 201, body: { enquiryType: 'EXISTING_LEGAL_ENTITY', companyName: 'QA Synthetic Main Company', requestedServices: ['N001 - Secretary and QFC Compliance Service'], headOfficeCountry: 'Qatar', branchCountry: 'Qatar', areaOfOperation: 'Qatar', details: { documentPeople: [
      { id: 'qa-person', files: [], row: { email: 'qa-contact@example.invalid', telephone: '+97455551234', dualCitizenship: 'Yes' }, positions: ['Contact Person', 'Director'] },
      { id: 'qa-entity', partyType: 'ENTITY', files: [], row: { ownershipPercentage: '100' }, positions: ['Shareholder'] }
    ] } } });
    async function pdf(name, lines) {
      const file = path.join(qaRoot, name);
      await new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margin: 50 }); const stream = fs.createWriteStream(file);
        stream.on('finish', resolve); stream.on('error', reject); doc.pipe(stream); doc.font('Helvetica').fontSize(12);
        lines.forEach(line => { doc.text(line); doc.moveDown(0.5); }); doc.end();
      });
      return file;
    }
    const files = {};
    files.cr = await pdf('qa-cr.pdf', ['Commercial Registration Extract', 'Company name: QA Synthetic Main Company', 'Commercial Registration Number: 09991', 'Date of Incorporation: 02/12/2020', 'Expiry Date: 31/12/2028', 'Legal form: Limited Liability Company', 'Registered office address: Office 12, Doha, Qatar', 'Share capital: USD 1,000,000']);
    files.tax = await pdf('qa-tax.pdf', ['Tax Card', 'Tax Identification Number: T12345', 'Expiry: 02/12/2028']);
    files.computer = await pdf('qa-computer.pdf', ['Computer Card', 'Establishment ID: 17-1234', 'Expiry: 02/12/2029']);
    files.licence = await pdf('qa-licence.pdf', ['Commercial License', 'Commercial License Number: LIC12345', 'Expiry: 02/12/2030']);
    files.entity = await pdf('qa-entity-cr.pdf', ['Commercial Registration Extract', 'Company name: QA Separate Shareholder LLC', 'Commercial Registration Number: 09992', 'Date of Incorporation: 02/12/2019', 'Legal form: Limited Liability Company', 'Registered office address: Office 22, Doha, Qatar', 'Share capital: USD 100,000']);
    files.extra = await pdf('qa-extra.pdf', ['Synthetic supporting document. No client information.']);
    for (const index of [1, 2]) {
      const file = await pdf(`qa-company-extra-${index}.pdf`, [`Synthetic company-only supplemental document ${index}.`]);
      const form = new FormData(); form.append('documentType', `Additional document upload ${index}`);
      form.append('file', new Blob([fs.readFileSync(file)], { type: 'application/pdf' }), path.basename(file));
      await api(`/enquiries/${enquiry.id}/attachments/upload`, { method: 'POST', form, expected: 201 });
    }
    const { checkDigit } = require('../dist/common/mrz');
    function identityImage(name, passportNumber, expiry, card = false) {
      const canvas = createCanvas(2000, 1400); const context = canvas.getContext('2d');
      context.fillStyle = 'white'; context.fillRect(0, 0, canvas.width, canvas.height); context.fillStyle = 'black'; context.font = '46px Arial';
      const lines = card ? ['State Of Qatar Residency Permit', 'ID.No: 29000000001', 'D.O.B: 01/01/1990', 'Expiry: 14/02/2027', 'Name: SAMPLE PERSON', 'Nationality: INDIA', 'Passport Number: 7751234', 'Passport Expiry: 07/01/2034'] : ['Passport', 'Surname: PERSON', 'Given Names: SAMPLE', `Passport Number: ${passportNumber}`, `Passport Expiry: ${expiry === '340107' ? '07/01/2034' : '02/04/2035'}`];
      lines.forEach((line, i) => context.fillText(line, 100, 100 + i * 95));
      if (!card) {
        const number = passportNumber.padEnd(9, '<'); const dob = '900101'; const optional = '<'.repeat(14);
        const first = 'P<INDPERSON<<SAMPLE'.padEnd(44, '<');
        const start = `${number}${checkDigit(number)}IND${dob}${checkDigit(dob)}F${expiry}${checkDigit(expiry)}${optional}${checkDigit(optional)}`;
        const second = start + checkDigit(start.slice(0, 10) + start.slice(13, 20) + start.slice(21, 43));
        context.font = '50px Consolas'; context.fillText(first, 100, 1180); context.fillText(second, 100, 1270);
      }
      const file = path.join(qaRoot, name); fs.writeFileSync(file, canvas.toBuffer('image/png')); return file;
    }
    files.qid = identityImage('qa-qid.png', '', '', true);
    files.primary = identityImage('qa-primary.png', 'Z7751234', '340107');
    files.second = identityImage('qa-second.png', 'X1234567', '350402');
    const assets = path.join(root, 'frontend/dist/assets');
    const css = fs.readFileSync(path.join(assets, fs.readdirSync(assets).find(name => name.endsWith('.css'))), 'utf8');
    const bundle = esbuild.buildSync({ stdin: { contents: `
      import React from 'react'; import {createRoot} from 'react-dom/client'; import {MemoryRouter,Routes,Route} from 'react-router-dom';
      import {AddEnquiryPage} from './frontend/src/pages/AddEnquiryPage'; import {AppLayout} from './frontend/src/layouts/AppLayout';
      createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/enquiries/${enquiry.id}/edit']}><Routes><Route element={<AppLayout/>}><Route path='/enquiries/:id/edit' element={<AddEnquiryPage/>}/></Route></Routes></MemoryRouter>);
    `, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/api'), 'import.meta.env.PROD': 'false' } });
    qaHtml = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
    browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
    const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 1000 });
    await page.evaluateOnNewDocument(value => localStorage.setItem('newoon_token', value), token);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${base}/qa`); await page.waitForFunction(() => document.getElementById('root').textContent.includes('Enquiry type'));
    const click = text => page.evaluate(text => { const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === text); if (!button) throw new Error(`Button missing: ${text}`); button.click(); }, text);
    async function upload(title, file) {
      const input = await page.evaluateHandle(title => [...document.querySelectorAll('article')].find(article => article.querySelector('h3')?.textContent === title)?.querySelector('input[type=file]'), title);
      assert.ok(input.asElement(), `Upload control ${title}`); await input.asElement().uploadFile(file);
      await page.waitForFunction(name => document.getElementById('root').textContent.includes(`${name}:`), { timeout: 160000 }, path.basename(file));
      console.log(`Uploaded and processed ${path.basename(file)}`);
    }
    await click('Next'); await page.waitForSelector('#attachments-panel-company');
    for (const index of [1, 2]) assert.ok(await page.$(`[aria-label="View qa-company-extra-${index}.pdf"]`));
    await upload('Commercial Registration Extract (English)', files.cr);
    await upload('Tax Card', files.tax); await upload('Entity Card / Computer Card', files.computer); await upload('Commercial License', files.licence);
    let values = await page.$$eval('input,textarea', nodes => nodes.map(node => node.value));
    for (const value of ['09991', '02/12/2020', 'USD 1,000,000', 'T12345', '17-1234', 'LIC12345']) assert.ok(values.includes(value), `Real PDF extraction: ${value}`);
    await page.click('#attachments-tab-persons');
    for (const index of [1, 2]) assert.equal(await page.$(`[aria-label="View qa-company-extra-${index}.pdf"]`), null, 'Additional company files stay off the Persons/Entity tab');
    await upload('QID', files.qid); await upload('Primary passport', files.primary); await upload('Second passport', files.second);
    values = await page.$$eval('input', nodes => nodes.map(node => node.value));
    for (const value of ['29000000001', 'Z7751234', 'X1234567', '07/01/2034', '02/04/2035']) assert.ok(values.includes(value), `Real identity OCR: ${value}`);
    await page.evaluate(() => [...document.querySelectorAll('[aria-label="Party type"] button')].find(button => button.textContent.startsWith('Entity')).click());
    await upload('Commercial Registration Extract (Arabic)', files.entity);
    await upload('Additional entity documents', files.extra);
    await click('Update Enquiry'); await page.waitForFunction(() => document.getElementById('root').textContent.includes('Enquiry updated successfully.'), { timeout: 30000 });
    const reopened = await api(`/enquiries/${enquiry.id}`);
    assert.equal(reopened.attachments.length, 11);
    const person = reopened.details.documentPeople.find(person => person.id === 'qa-person');
    const entity = reopened.details.documentPeople.find(person => person.id === 'qa-entity');
    assert.equal(person.row.passportNumber, 'Z7751234'); assert.equal(person.row.additionalPassportNumber, 'X1234567');
    assert.equal(person.row.additionalPassportExpiry, '2035-04-02'); assert.equal(entity.row.fullName, 'QA Separate Shareholder LLC');
    assert.equal(reopened.keyContactEmail, 'qa-contact@example.invalid'); assert.equal(reopened.keyContactPhone, '+97455551234');
    assert.equal(reopened.details.companyProfile.taxExpiryDate, '2028-12-02');
    assert.equal(reopened.companyName, 'QA Synthetic Main Company');
    for (const attachment of reopened.attachments) {
      const response = await fetch(`${base}/api/enquiries/${enquiry.id}/attachments/${attachment.id}/view`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200, `View ${attachment.fileName}`); assert.ok((await response.arrayBuffer()).byteLength > 100);
    }
    await page.reload(); await page.waitForFunction(() => document.getElementById('root').textContent.includes('Enquiry type'));
    await click('Next'); await page.waitForSelector('#attachments-panel-company'); await page.click('#attachments-tab-persons');
    values = await page.$$eval('input', nodes => nodes.map(node => node.value)); assert.ok(values.includes('X1234567'), 'Second passport survives actual database reload');
    await page.screenshot({ path: path.join(qaRoot, 'saved-person-desktop.png'), fullPage: true });
    await page.setViewport({ width: 390, height: 1000 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1, { timeout: 5000 }).catch(async error => {
      await page.screenshot({ path: path.join(qaRoot, 'mobile-overflow.png'), fullPage: true });
      console.error(await page.evaluate(() => [...document.querySelectorAll('#root *')].map(node => ({ tag: node.tagName, class: node.className, text: node.textContent.slice(0, 70), rect: node.getBoundingClientRect().toJSON() })).filter(node => node.rect.width && node.rect.right > innerWidth + 1).slice(0, 12)));
      throw error;
    });
    await page.screenshot({ path: path.join(qaRoot, 'saved-person-mobile.png'), fullPage: true });
    assert.deepEqual(errors, []);
    await api(`/enquiries/${enquiry.id}/status`, { method: 'PATCH', body: { status: 'SUBMITTED_TO_AML_SUPERVISOR' } });
    await api(`/enquiries/${enquiry.id}/status`, { method: 'PATCH', body: { status: 'READY_FOR_KYC' } });
    const kyc = await api(`/enquiries/${enquiry.id}/convert-to-kyc`, { method: 'POST', expected: 201 });
    const sections = await prisma.kycSectionData.findMany({ where: { tenantId, kycForm: { kycCaseId: kyc.id } } });
    assert.ok(JSON.stringify(sections).includes('X1234567'), 'Second passport preserved in real KYC section data');
    assert.ok(JSON.stringify(sections).includes('QA Separate Shareholder LLC'), 'Corporate shareholder preserved in KYC');
    assert.ok(JSON.stringify(sections).includes('LIC12345'), 'Licence retained in KYC');
    console.log('Real database save/reopen and KYC conversion passed.');
    for (const type of ['docx', 'pdf']) {
      const generated = await api(`/kyc/${kyc.id}/form/generate-${type}`, { method: 'POST', expected: 201 });
      const response = await fetch(`${base}/api/kyc/${kyc.id}/form/generated-documents/${generated.id}/download`, { headers: { Authorization: `Bearer ${token}` } });
      assert.equal(response.status, 200); const bytes = Buffer.from(await response.arrayBuffer());
      assert.ok(bytes.length > 1000); assert.equal(bytes.subarray(0, type === 'pdf' ? 5 : 2).toString(), type === 'pdf' ? '%PDF-' : 'PK');
      fs.writeFileSync(path.join(qaRoot, `generated-kyc.${type}`), bytes);
      if (type === 'docx') {
        const zip = new (require('pizzip'))(bytes);
        assert.ok(zip.file('word/document.xml').asText().includes('QA Synthetic Main Company'));
      } else {
        const { IdDocumentReaderService } = require('../dist/compliance-clients/id-document-reader.service');
        const renderer = new IdDocumentReaderService();
        try {
          const pages = await renderer.pdfPages(bytes, 1);
          assert.ok(pages[0]?.length > 1000);
          fs.writeFileSync(path.join(qaRoot, 'generated-kyc-first-page.png'), pages[0]);
        } finally { await renderer.onApplicationShutdown(); }
      }
      console.log(`Actual KYC ${type.toUpperCase()} generation/download passed.`);
    }
    const form = new FormData(); form.append('files', new Blob(['not a real PDF'], { type: 'application/pdf' }), 'invalid.pdf'); form.append('documentType', 'Tax Card');
    await api('/enquiries/company-documents/read', { method: 'POST', form, expected: 400 });
    console.log(`PASS: real local login, 11 dummy uploads, PDF extraction, QID/passport OCR, View, company/entity isolation, save/reopen, mobile layout, KYC conversion, DOCX/PDF downloads/rendering and invalid-file rejection. Evidence: ${qaRoot}`);
  } finally {
    if (browser) await browser.close();
    if (app) await app.close();
    if (tenantId) {
      await prisma.$transaction(async tx => {
        await tx.kycCase.deleteMany({ where: { tenantId } });
        await tx.enquiry.deleteMany({ where: { tenantId } });
        await tx.client.deleteMany({ where: { tenantId } });
        await tx.clientService.deleteMany({ where: { tenantId } });
        await tx.auditLog.deleteMany({ where: { tenantId } });
        if (userId) await tx.user.deleteMany({ where: { id: userId, tenantId } });
        await tx.tenant.delete({ where: { id: tenantId } });
      });
      console.log('Temporary QA tenant/account/records removed. Existing data was not reset or seeded.');
    }
    await prisma.$disconnect();
    for (const directory of ['enquiry-uploads', 'legal-uploads', 'browser-temp']) {
      const target = path.resolve(qaRoot, directory);
      assert.ok(target.startsWith(`${qaRoot}${path.sep}`));
      fs.rmSync(target, { recursive: true, force: true });
    }
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
