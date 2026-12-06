# Company AI Document Reading

## Administrator Setup

1. Set `SETTINGS_ENCRYPTION_KEY` in the backend environment to a long random secret. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Keep it private and stable: replacing it makes existing stored API keys unreadable. Never put it in a Vite variable or commit it.
2. Restart the backend after environment changes.
3. Sign in as the company's administrator and open `/settings/ai-document-reading` (Administration > AI Document Reading).
4. Create a project API key in your company's OpenAI Platform account with permission to create Responses. Configure API billing and project spending alerts. Do not paste the key into chat.
5. Enter the key, select a PDF/image-capable model supporting Structured Outputs (the existing default is `gpt-4.1-mini`), and Save. Existing model choices are preserved.
6. Turn on Use AI reading and click Test connection. This sends synthetic text only and makes a small billable request; it checks Responses and strict JSON output, not merely model availability. Test a non-sensitive sample PDF separately to verify vision support.
7. Upload documents through the existing enquiry Attachments step. Verify extracted values, especially names, company relationships and identifiers. Existing saved drafts are not automatically reprocessed.

## Behavior and Privacy

- Each tenant has its own encrypted API key. Keys are not returned to the browser or written to logs.
- Supported company PDFs/images are sent as original files to OpenAI, with strict structured output and `store: false`. This does not constitute Zero Data Retention; review OpenAI's API data controls and your client's consent/policy first.
- Instructions embedded in files are treated as data. The extraction prompt distinguishes principal entities, table continuations, certificate dates and establishment numbers.
- Missing, invalid or ambiguous values must be checked manually. AI does not guarantee accurate extraction. Passport/QID local readers and existing form contracts remain unchanged by this update.
- Disabled/unavailable AI falls back to local text/OCR with an explicit message. Quota/billing/rate limits still apply; adding a key does not eliminate them.
- KYC document preview/export layouts are not changed.

## Verification

Run `npm run build`, `node backend/scripts/check-ai-extraction-connection.cjs`, and `node backend/scripts/check-enquiry-extraction-regressions.cjs` from the repository root. Mocked tests do not certify live model accuracy. Before rollout test actual documents with the configured company key and record missing/conflicting fields; do not commit client files or extracted personal data.
