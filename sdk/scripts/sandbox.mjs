// Runs one real payment through a provider's sandbox with your own test credentials, and writes a report
// without secrets that can serve as evidence in registry/research.json.
//   MOYASAR_SECRET_KEY=sk_test_… npm run sandbox -- moyasar [--amount 1000] [--currency SAR]
// With `--create-only` it stops before the customer's part: the provider took the keys and the request, and the
// payment could be read back. That runs unattended, but it is less than a payment.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { Payments, isPaid } from '../dist/index.js';

const { values, positionals: [provider] } = parseArgs({ allowPositionals: true, options: { amount: { type: 'string' }, currency: { type: 'string' }, country: { type: 'string' }, 'create-only': { type: 'boolean' } } });
if (!provider) { console.error('Usage: npm run sandbox -- <provider> [--amount 1000] [--currency SAR] [--country SA] [--create-only]'); process.exit(1); }
const steps = [];
const payments = new Payments({ provider, environment: 'sandbox', onTrace: ({ operation, ok, durationMs, attempt, errorCode }) => steps.push({ operation, ok, durationMs, attempt, errorCode }) });
const { capabilities, operations } = await payments.describe(provider);
const currency = values.currency ?? capabilities.currencies[0];
const request = {
  amount: Number(values.amount ?? 1000), currency, reference: `sbx-${Date.now().toString(36)}`, description: 'Bridrail sandbox check', returnUrl: 'https://example.com/return',
  customer: { firstName: 'Test', lastName: 'Customer', email: 'test@example.com', phone: '+966500000000', registeredAt: '2025-01-01' },
  billing: { line1: 'Test Street 1', city: 'Riyadh', postalCode: '12211', country: values.country ?? capabilities.countries[0] }, webhookUrl: 'https://example.com/webhook',
  items: [{ name: 'Test item', quantity: 1, unitAmount: Number(values.amount ?? 1000), category: 'Other', reference: 'test' }],
  providerOptions: { iyzico: { identityNumber: process.env.IYZICO_TEST_IDENTITY_NUMBER } },
};
const results = {};
const ask = createInterface({ input: process.stdin, output: process.stdout });
try {
  const payment = await payments.create(request);
  results.create = payment.status;
  console.log(`Created ${payment.id}. Pay it with one of the provider's test cards:`);
  console.log(payment.nextAction?.type === 'redirect' ? payment.nextAction.url : JSON.stringify(payment.nextAction, null, 2));
  if (!values['create-only']) await ask.question('Press Enter when you have paid. ');
  const paid = await payments.retrieve(payment.id);
  results.retrieve = { status: paid.status, amountMatches: isPaid(paid, request), referenceMatches: paid.reference === request.reference };
  if (isPaid(paid, request) && operations.includes('refund')) {
    const amount = capabilities.partialRefund ? Math.floor(request.amount / 2) : request.amount;
    const refund = await payments.refund({ paymentId: paid.transactionId ?? paid.id, amount, idempotencyKey: `${request.reference}-refund` });
    results.refund = refund.status;
  }
} catch (error) {
  results.error = error.toJSON?.() ?? error.message;
} finally { ask.close(); }
const report = { provider, level: values['create-only'] ? 'created and read back, not paid' : 'paid', environment: 'sandbox', date: new Date().toISOString(), node: process.version, amount: request.amount, currency, results, steps, webhook: 'not covered by this script' };
mkdirSync(new URL('../docs/verification/', import.meta.url), { recursive: true });
const path = `docs/verification/${provider}-${report.date.slice(0, 10)}.json`;
writeFileSync(new URL(`../${path}`, import.meta.url), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(results, null, 2));
console.log(`Wrote ${path}. Read it before you share it.`);
if (results.error || !(values['create-only'] ? results.create === 'requires_action' && results.retrieve : results.retrieve?.amountMatches)) process.exitCode = 1;
