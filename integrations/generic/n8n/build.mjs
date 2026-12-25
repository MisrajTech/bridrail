// Writes the workflow you import into n8n, with verify.js inside: node n8n/build.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
const out = new URL('payment-to-journal.json', import.meta.url);
const node = (id, name, type, typeVersion, x, parameters, more = {}) => ({ id, name, type: `n8n-nodes-base.${type}`, typeVersion, position: [x, 300], parameters, ...more });
const nodes = [
  node('1', 'Bridrail webhook', 'webhook', 2, 200, { httpMethod: 'POST', path: 'bridrail', responseMode: 'lastNode', options: { rawBody: true } }, { webhookId: 'bridrail' }),
  node('2', 'Is it genuine?', 'code', 2, 420, { mode: 'runOnceForAllItems', jsCode: readFileSync(new URL('verify.js', import.meta.url), 'utf8') }),
  node('3', 'Paid?', 'filter', 2, 640, { conditions: { options: { caseSensitive: true, typeValidation: 'strict' }, combinator: 'and', conditions: [{ id: 'paid', leftValue: '={{ $json.type }}', rightValue: 'payment.succeeded', operator: { type: 'string', operation: 'equals' } }] }, options: {} }),
  node('4', 'Ask the gateway', 'httpRequest', 4.2, 860, { url: '={{ $env.BRIDRAIL_URL }}/v1/payments/{{ encodeURIComponent($json.payment.id) }}', authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth', options: {} }),
  node('6', 'Really paid?', 'filter', 2, 1080, { conditions: { options: { caseSensitive: true, typeValidation: 'strict' }, combinator: 'and', conditions: [{ id: 'taken', leftValue: '={{ $json.status }}', rightValue: 'succeeded', operator: { type: 'string', operation: 'equals' } }] }, options: {} }),
  node('5', 'Your accounting system', 'httpRequest', 4.2, 1300, { method: 'POST', url: 'https://middleware.example/journal', sendHeaders: true, headerParameters: { parameters: [{ name: 'Idempotency-Key', value: '=payment:{{ $json.transactionId ?? $json.id }}' }] }, sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify({ id: "payment:" + ($json.transactionId ?? $json.id), reference: $json.reference, currency: $json.currency, amountMinor: $json.amount, status: $json.status }) }}', options: {} }),
];
const connections = Object.fromEntries(nodes.slice(0, -1).map(({ name }, at) => [name, { main: [[{ node: nodes[at + 1].name, type: 'main', index: 0 }]] }]));
const text = `${JSON.stringify({ name: 'Bridrail: a paid order into the books', nodes, connections, settings: { executionOrder: 'v1' }, active: false }, null, 2)}\n`;
if (process.argv.includes('--check')) { if (readFileSync(out, 'utf8') !== text) { console.error('Out of date: node n8n/build.mjs'); process.exit(1); } } else writeFileSync(out, text);
