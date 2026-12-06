const assert = require('node:assert/strict');
const { AiSettingsService } = require('../dist/ai-settings/ai-settings.service');
const { DocumentReaderService } = require('../dist/compliance-clients/document-reader.service');

async function main() {
  const original = global.fetch;
  const credentials = { apiKey: 'synthetic-not-a-real-key', model: 'gpt-4.1-mini' };
  try {
    const settings = new AiSettingsService({});
    settings.credentialsFor = async () => credentials;
    global.fetch = async (url, options) => {
      assert.ok(url.endsWith('/responses'));
      const body = JSON.parse(options.body);
      assert.equal(body.store, false);
      assert.equal(body.text.format.strict, true);
      assert.ok(!body.input.includes('synthetic-not-a-real-key'));
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: '{"companyName":"Example Test LLC"}' }] }] }) };
    };
    assert.equal((await settings.test({ tenantId: 'test' })).ok, true);
    global.fetch = async () => ({ ok: false, status: 429 });
    assert.equal((await settings.test({ tenantId: 'test' })).ok, false);
    const reader = new DocumentReaderService({ credentialsFor: async () => credentials }, {});
    reader.readLocally = async () => ({ document: {}, company: {}, people: [], method: 'NONE', message: 'Local fallback.' });
    const file = { buffer: Buffer.from('%PDF-synthetic'), originalname: 'test.pdf', mimetype: 'application/pdf' };
    global.fetch = async (url, options) => {
      const body = JSON.parse(options.body);
      assert.equal(body.store, false);
      assert.equal(body.input[0].content[1].type, 'input_file');
      return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: '{"document":{"expiryDate":"2026-12-31"},"company":{"legalName":"Example LLC"},"people":[]}' }] }] }) };
    };
    assert.equal((await reader.read('test', 'CR_EXTRACT_EN', file)).company.legalName, 'Example LLC');
    for (const type of ['CR_EXTRACT_EN', 'CR_EXTRACT_AR', 'PUBLIC_CR']) {
      assert.equal((await reader.read('test', type, file)).company.crExpiryDate, '2026-12-31', `${type} maps the document expiry to the company profile`);
    }
    assert.equal((await reader.read('test', 'CERT_INCORPORATION', file)).company.crExpiryDate, undefined, 'Certificate metadata must not become CR expiry');
    global.fetch = async () => ({ ok: true, json: async () => ({ status: 'incomplete' }) });
    const incomplete = await reader.read('test', 'CR_EXTRACT_EN', file);
    assert.equal(incomplete.method, 'NONE');
    assert.match(incomplete.message, /incomplete/);
    global.fetch = async () => ({ ok: false, status: 429 });
    assert.match((await reader.read('test', 'CR_EXTRACT_EN', file)).message, /quota or rate limit/);
    console.log('AI connection/extraction checks passed (mock provider, no client files or live API calls).');
  } finally { global.fetch = original; }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
