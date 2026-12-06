const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const puppeteer = require('puppeteer-core');
const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const bundle = esbuild.buildSync({ stdin: { contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {ToastProvider} from './frontend/src/components/ToastProvider';
    import {AttachmentDownloadButton} from './frontend/src/components/AttachmentDownloadButton';
    window.calls=0;
    const download=()=>{window.calls++;return new Promise((resolve,reject)=>{window.done=resolve;window.fail=()=>reject(new Error('Synthetic failure'));});};
    createRoot(document.getElementById('root')).render(<ToastProvider><div style={{padding:24,display:'flex',gap:16}}>
      <AttachmentDownloadButton label="Download company files" zip onDownload={download}/>
      <AttachmentDownloadButton label="Download sample.pdf" iconOnly onDownload={download}/>
    </div></ToastProvider>);
  `, resolveDir: process.cwd(), loader: 'tsx' }, define: { 'import.meta.env.VITE_API_URL': '"/api"' }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic' });
  const assets = 'frontend/dist/assets';
  const css = fs.readFileSync(path.join(assets, fs.readdirSync(assets).find(name => name.endsWith('.css'))), 'utf8');
  const browser = await puppeteer.launch({ executablePath: process.env.CHROMIUM_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', headless: true });
  try {
    for (const width of [390, 1440]) {
      const page = await browser.newPage();
      await page.setViewport({ width, height: 700 });
      await page.setContent(`<style>${css}</style><div id="root"></div><script>${bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')}</script>`);
      await page.waitForSelector('[aria-label="Download company files"]');
      await page.click('[aria-label="Download company files"]');
      await page.waitForSelector('button[aria-busy="true"]:disabled');
      assert.ok(await page.evaluate(() => document.body.textContent.includes('Preparing ZIP...')));
      await page.evaluate(() => document.querySelector('button').click());
      assert.equal(await page.evaluate(() => window.calls), 1);
      fs.mkdirSync('node_modules/.cache/download-loading', { recursive: true });
      await page.screenshot({ path: `node_modules/.cache/download-loading/${width}.png` });
      await page.evaluate(() => window.done());
      await page.waitForFunction(() => document.body.textContent.includes('Download started.'));
      await page.click('[aria-label="Download sample.pdf"]');
      await page.waitForFunction(() => document.body.textContent.includes('Downloading...'));
      await page.evaluate(() => window.fail());
      await page.waitForFunction(() => document.body.textContent.includes('Unable to download.'));
      assert.equal(await page.$eval('[aria-label="Download sample.pdf"]', button => button.disabled), false);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.close();
    }
  } finally { await browser.close(); }
  console.log('Download loading controls passed: ZIP/single progress, duplicate protection, success, error/retry, mobile/desktop.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
