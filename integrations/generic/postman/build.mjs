// Makes the Postman collection from the SDK's OpenAPI document: node integrations/generic/postman/build.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
const spec = JSON.parse(readFileSync(new URL('../../../sdk/openapi.json', import.meta.url), 'utf8'));
const out = new URL('bridrail.postman_collection.json', import.meta.url);
const skip = new Set(['/metrics', '/mcp', '/v1/webhooks/{provider}']);
const example = (schema, media) => media?.example ?? Object.values(media?.examples ?? {})[0]?.value ?? schema?.example ?? Object.fromEntries((schema?.required ?? []).map((name) => { const field = schema.properties[name]; return [name, field.example ?? field.enum?.[0] ?? { integer: 15000, array: [], boolean: true }[field.type] ?? { currency: 'SAR', reference: 'order_123' }[name] ?? name]; }));
const folders = new Map();
for (const [path, methods] of Object.entries(spec.paths)) for (const [method, operation] of Object.entries(methods)) {
  if (skip.has(path) || !operation.operationId) continue;
  const parameters = operation.parameters ?? [], media = operation.requestBody?.content?.['application/json'];
  const parts = path.split('/').filter(Boolean).map((part) => part.replace(/^\{(.+)\}$/, ':$1'));
  const query = parameters.filter((one) => one.in === 'query').map(({ name, description, required }) => ({ key: name, value: '', description, disabled: !required }));
  const item = { name: operation.summary, request: {
    method: method.toUpperCase(), description: operation.description,
    header: [...(media ? [{ key: 'Content-Type', value: 'application/json' }] : []), ...parameters.filter((one) => one.in === 'header').map(({ name, description }) => ({ key: name, value: '{{$guid}}', description, disabled: true }))],
    url: { raw: `{{url}}/${parts.join('/')}`, host: ['{{url}}'], path: parts, ...(query.length ? { query } : {}), variable: parameters.filter((one) => one.in === 'path').map(({ name, description }) => ({ key: name, value: name === 'paymentId' ? '{{paymentId}}' : '', description })) },
    ...(media ? { body: { mode: 'raw', raw: JSON.stringify(example(media.schema, media), null, 2), options: { raw: { language: 'json' } } } } : {}),
  }, ...(operation.operationId === 'create_payment' ? { event: [{ listen: 'test', script: { type: 'text/javascript', exec: ["if (pm.response.code === 201) pm.collectionVariables.set('paymentId', pm.response.json().id);"] } }] } : {}) };
  const stage = operation['x-stage'] ?? 'other';
  folders.set(stage, [...(folders.get(stage) ?? []), item]);
}
const names = { discover: 'Look around', simulate: 'Simulate', read: 'Ask', execute: 'Move money', other: 'Gateway' };
const text = `${JSON.stringify({
  info: { name: 'Bridrail gateway', description: `Made from openapi.json ${spec.info.version}. Set "url" and "key" in the variables. With PAYMENT_PROVIDER=mock no money moves.`, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{key}}', type: 'string' }] },
  variable: [{ key: 'url', value: 'http://127.0.0.1:8080' }, { key: 'key', value: '' }, { key: 'paymentId', value: '' }],
  item: [...folders].map(([stage, item]) => ({ name: names[stage] ?? stage, item })),
}, null, 2)}\n`;
if (process.argv.includes('--check')) { if (readFileSync(out, 'utf8') !== text) { console.error('Out of date: node postman/build.mjs'); process.exit(1); } } else writeFileSync(out, text);
