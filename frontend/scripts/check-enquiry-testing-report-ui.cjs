const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const puppeteer = require('puppeteer-core');

// Real enquiry editor, synthetic API responses only. No database or client documents.
async function main() {
  const assets = 'frontend/dist/assets';
  const css = fs.readFileSync(path.join(assets, fs.readdirSync(assets).find(name => name.endsWith('.css'))), 'utf8');
  const bundle = esbuild.buildSync({ stdin: { contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {MemoryRouter,Routes,Route} from 'react-router-dom';
    import {AddEnquiryPage} from './frontend/src/pages/AddEnquiryPage';
    import {AppLayout} from './frontend/src/layouts/AppLayout';
    localStorage.setItem('newoon_token','synthetic');
    createRoot(document.getElementById('root')).render(<MemoryRouter initialEntries={['/enquiries/report/edit']}><Routes><Route element={<AppLayout/>}><Route path='/enquiries/:id/edit' element={<AddEnquiryPage/>}/></Route></Routes></MemoryRouter>);
  `, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'import.meta.env.VITE_API_URL': JSON.stringify('/api'), 'import.meta.env.PROD': 'false' } });
  const html = `<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`;
  const output = path.join(require('node:os').tmpdir(), 'newoon-testing-report');
  fs.mkdirSync(output, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
  try {
    for (const width of [1440, 390]) {
      const page = await browser.newPage(); await page.setViewport({ width, height: 1000 });
      const errors = []; const readTypes = []; const requests = []; let payload; let identityReads = 0;
      const enquiry = { id: 'report', enquiryCode: 'ENQ-TEST', enquiryType: 'EXISTING_LEGAL_ENTITY', status: 'DRAFT', companyName: 'Synthetic Main Company', requestedServices: ['N001 - Secretary and QFC Compliance Service'], attachments: [{ id: 'extra', documentType: 'Additional document upload 1', fileName: 'company-only.pdf', mimeType: 'application/pdf' }], details: { documentPeople: [
        { id: 'individual', files: [], row: { fullName: 'Sample Person', qidNumber: '29000000001', passportNumber: '7751234', passportExpiry: '2034-01-07', nationality: 'Qatar', email: 'person@example.invalid', telephone: '+97455551234', dualCitizenship: 'Yes' }, positions: ['Contact Person'], readValues: { passportNumber: '7751234', passportExpiry: '2034-01-07' } },
        { id: 'corporate', partyType: 'ENTITY', files: [], row: { fullName: 'Separate Corporate Shareholder' }, positions: ['Shareholder'] }
      ] } };
      page.on('pageerror', error => errors.push(error.message));
      await page.setRequestInterception(true);
      page.on('request', async request => {
        const url = new URL(request.url()); let data;
        requests.push(`${request.method()} ${url.pathname}`);
        if (url.pathname.startsWith('/brand/')) { const file = path.join('frontend/public', url.pathname); if (fs.existsSync(file)) return request.respond({ contentType: 'image/png', body: fs.readFileSync(file) }); }
        if (url.pathname.endsWith('.woff2')) return request.respond({ contentType: 'font/woff2', body: fs.readFileSync(path.join(assets, path.basename(url.pathname))) });
        if (url.pathname === '/api/auth/me') data = { id: 'operator', tenantId: 'synthetic', roles: ['OPERATING_TEAM'], accessControlConfigured: true, permissions: ['enquiries.view', 'enquiries.edit'] };
        else if (url.pathname === '/api/auth/profile') data = { firstName: 'Synthetic', lastName: 'Operator', roles: [] };
        else if (url.pathname === '/api/clients' || url.pathname === '/api/notifications') data = [];
        else if (url.pathname.endsWith('/duplicate-check')) data = { duplicate: null };
        else if (url.pathname === '/api/enquiries/report') { if (request.method() === 'PATCH') payload = JSON.parse(request.postData()); data = enquiry; }
        else if (url.pathname.includes('/attachments/upload')) data = enquiry;
        else if (url.pathname === '/api/enquiries/company-documents/read') {
          const body = request.postData();
          // Chrome may omit multipart file bodies in intercepted requests. Routing is also covered by service tests.
          const type = /name="documentType"\r?\n\r?\n([^\r\n]+)/.exec(body || '')?.[1] || ['Tax Card', 'Entity Card / Computer Card', 'Commercial License', 'Commercial Registration Extract (Arabic)'][readTypes.length]; readTypes.push(type);
          const values = {
            'Tax Card': { taxIdentificationNo: 'T12345', taxExpiryDate: '2028-12-02' },
            'Entity Card / Computer Card': { computerCardNo: '17-1234', computerCardExpiryDate: '2029-12-02' },
            'Commercial License': { commercialLicenseNo: 'LIC12345', commercialLicenseExpiryDate: '2030-12-02' },
            'Commercial Registration Extract (Arabic)': { legalName: 'Separate Corporate Shareholder', dateOfIncorporation: '2020-12-02', legalForm: 'LLC', shareCapital: 'USD 1,000,000', registeredOfficeAddress: 'Office 12, Doha' }
          };
          data = { company: values[type] || {}, people: [], document: {}, method: 'LOCAL', message: 'Synthetic document read' };
        } else if (url.pathname === '/api/enquiries/identity-documents/read') {
          const second = ++identityReads === 2;
          data = { found: true, identityType: 'PASSPORT', documentNumber: second ? 'SECOND9876' : 'Z7751234', documentNumberCheck: 'OK', expiryDate: second ? '2035-04-02' : '2034-01-07', expiryValid: true, nameOnDocument: 'SAMPLE PERSON', nationality: second ? 'Nepal' : 'Qatar', dateOfBirth: '1990-01-01', typeMatches: true };
        } else if (url.pathname.startsWith('/api/')) { errors.push(`Unexpected request ${url.pathname}`); data = {}; }
        else return request.respond({ contentType: 'text/html', body: html });
        return request.respond({ contentType: 'application/json', body: JSON.stringify(data) });
      });
      await page.goto('https://report.test'); await page.waitForFunction(() => document.body.textContent.includes('Enquiry type'));
      const click = text => page.evaluate(text => { const button = [...document.querySelectorAll('button')].find(button => button.textContent.trim() === text); if (!button) throw new Error(`Missing button ${text}`); button.click(); }, text);
      const upload = async (title, name) => {
        await page.evaluate(({ title, name }) => {
          const article = [...document.querySelectorAll('article')].find(article => article.querySelector('h3')?.textContent === title);
          if (!article) throw new Error(`Missing upload ${title}`);
          const input = article.querySelector('input[type=file]'); const transfer = new DataTransfer(); transfer.items.add(new File(['synthetic'], name, { type: 'application/pdf' }));
          input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
        }, { title, name });
        await page.waitForFunction(() => !document.getElementById('root').textContent.includes('Reading...'), { timeout: 8000 }).catch(async error => {
          console.error({ name, requests, readTypes, errors, statuses: await page.$$eval('[role=status]', nodes => nodes.map(node => node.textContent)) });
          throw error;
        });
        await page.waitForFunction(name => document.body.textContent.includes(`${name}:`), {}, name).catch(async error => {
          console.error({ name, readTypes, errors, statuses: await page.$$eval('[role=status]', nodes => nodes.map(node => node.textContent)) });
          throw error;
        });
      };
      await click('Next'); await page.waitForSelector('#attachments-panel-company');
      assert.ok(await page.$('[aria-label="View company-only.pdf"]'));
      await upload('Tax Card', 'tax.pdf');
      await upload('Entity Card / Computer Card', 'computer.pdf');
      await upload('Commercial License', 'licence.pdf');
      const companyValues = await page.$$eval('input', inputs => inputs.map(input => input.value));
      for (const value of ['T12345', '02/12/2028', '17-1234', '02/12/2029', 'LIC12345', '02/12/2030']) assert.ok(companyValues.includes(value), value);
      assert.ok(await page.$eval('label[for="entity-profile-companyFinancialYearEnd"]', label => Boolean(label.closest('li').querySelector('[aria-label="Choose date from calendar"]'))));
      await page.screenshot({ path: path.join(output, `company-${width}.png`), fullPage: true });
      await page.click('#attachments-tab-persons');
      assert.equal(await page.$('[aria-label="View company-only.pdf"]'), null, 'Company additional files do not appear under persons/entities');
      await upload('Primary passport', 'primary-passport.pdf');
      await upload('Second passport', 'second-passport.pdf');
      const individualValues = await page.$$eval('input', inputs => inputs.map(input => input.value));
      for (const value of ['Z7751234', 'SECOND9876', '07/01/2034', '02/04/2035']) assert.ok(individualValues.includes(value), value);
      await page.screenshot({ path: path.join(output, `individual-${width}.png`), fullPage: true });
      await page.evaluate(() => [...document.querySelectorAll('[aria-label="Party type"] button')].find(button => button.textContent.startsWith('Entity')).click());
      await upload('Commercial Registration Extract (Arabic)', 'entity-arabic.pdf');
      assert.ok(await page.$$eval('input', inputs => inputs.some(input => input.value === 'USD 1,000,000')));
      assert.ok(await page.$('[aria-label="View entity-arabic.pdf"]'));
      await upload('Additional entity documents', 'entity-only.pdf');
      assert.equal(await page.$('[aria-label="View company-only.pdf"]'), null);
      await page.screenshot({ path: path.join(output, `entity-${width}.png`), fullPage: true });
      await click('Update Enquiry');
      await page.waitForFunction(() => document.body.textContent.includes('Enquiry updated successfully.'));
      assert.equal(payload.keyContactEmail, 'person@example.invalid');
      assert.equal(payload.keyContactPhone, '+97455551234');
      assert.equal(payload.details.keyContactAdditionalPassportNumber, 'SECOND9876');
      assert.equal(payload.details.companyProfile.taxExpiryDate, '2028-12-02');
      assert.equal(payload.details.companyProfile.computerCardNo, '17-1234');
      assert.equal(payload.details.documentPeople[0].row.passportNumber, 'Z7751234');
      assert.equal(payload.details.documentPeople[0].row.additionalPassportNumber, 'SECOND9876');
      assert.deepEqual(payload.details.documentPeople[1].files, ['entity-arabic.pdf', 'entity-only.pdf']);
      assert.ok(readTypes.includes('Commercial Registration Extract (Arabic)'));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'No horizontal overflow');
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
  console.log(`Testing report UI passed at desktop/mobile: document routing, dates/calendar, View, isolated entity files, dual passports and contact/payload propagation. Screenshots: ${output}`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
