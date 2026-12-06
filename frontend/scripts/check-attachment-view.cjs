const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const bundle = esbuild.buildSync({ stdin: { contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {DocumentCard} from './frontend/src/components/AttachmentsPanel';
    createRoot(document.getElementById('root')).render(<DocumentCard title="Tax Card" names={['synthetic-tax-card.pdf']} onSelect={()=>{}} onRemoveName={()=>{}} onView={name=>{window.viewed=name}} />);
  `, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic' });
  const dir = 'frontend/dist/assets';
  const css = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find(name => name.endsWith('.css'))), 'utf8');
  const browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
  try {
    for (const width of [390, 1440]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height: 800 });
      await page.setContent(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script></body></html>`);
      await page.waitForSelector('[aria-label="View synthetic-tax-card.pdf"]');
      await page.click('[aria-label="View synthetic-tax-card.pdf"]');
      assert.equal(await page.evaluate(() => window.viewed), 'synthetic-tax-card.pdf');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.close();
    }
  } finally { await browser.close(); }
  console.log('Attachment View controls passed at desktop and mobile widths.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
