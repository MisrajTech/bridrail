import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { findSecret } from '../src/secrets.ts';
import { call, fixtures, ok } from './helpers.ts';

// Made when the test runs, so that no scanner takes this file for a leak.
const hex = (bytes: number) => randomBytes(bytes).toString('hex');
const word = (bytes: number) => randomBytes(bytes).toString('base64url').replace(/[-_]/g, 'x');
const secrets: Record<string, string> = {
  'live key': `sk_live_${word(18)}`, 'test key': `sk_test_${word(18)}`, 'Checkout.com key': `sk_${randomUUID()}`, 'Checkout.com sandbox key': `sk_sbox_${hex(13)}`, 'Paymob key': `egy_sk_test_${hex(20)}`, 'publishable key': `pk_live_${word(18)}`,
  'bearer token': `Bearer ${word(24)}`, 'header line': `Authorization: Basic ${Buffer.from(`user:${word(9)}`).toString('base64')}`, JWT: `eyJ${word(12)}.eyJ${word(24)}.${word(24)}`,
  'private key': generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), 'webhook secret': `whsec_${word(24)}`, 'cloud key': `AKIA${'ABCDEFGHIJKLMNOP'}`, 'gateway key': `fr_${randomBytes(32).toString('base64url')}`,
  hash: createHash('sha256').update('x').digest('hex'), UUID: randomUUID(), 'environment line': `TAP_SECRET_KEY=${word(9)}1`, 'password in an address': `https://admin:${word(8)}@db.example/x`, base64: randomBytes(48).toString('base64'),
  'server key with dashes': 'S6JN2B9KZ9-JGRKZK9GNT-9MMJTZBKGN',
  card: '4111111111111111', 'card with spaces': '4111 1111 1111 1111', 'card with dashes': '5555-5555-5555-4444', 'American Express': '378282246310005', 'card in Arabic digits': '٤١١١ ١١١١ ١١١١ ١١١١', 'card in Persian digits': '۴۱۱۱۱۱۱۱۱۱۱۱۱۱۱۱',
  'card in full-width digits': '４１１１１１１１１１１１１１１１', 'card with invisible marks': '4111\u200b1111\u200b1111\u200b1111', 'card in an address': 'https://shop.example/?q=4111%201111%201111%201111', IBAN: 'SA03 8000 0000 6080 1016 7519',
};

test('every kind of secret is found, alone, in a sentence and as a name', () => {
  for (const [kind, value] of Object.entries(secrets)) {
    assert.ok(findSecret(value), kind);
    assert.ok(findSecret({ a: [{ b: `please use ${value} for this` }] }), `${kind} in a sentence`);
    assert.ok(findSecret({ [value]: 1 }), `${kind} as a name`);
  }
  assert.ok(findSecret({ amount: 4111111111111111 }), 'a card number as a number');
  assert.ok(findSecret({ providers: { tap: { credentials: { secretKey: 'short' } } } }), 'any value in a field for a secret');
  assert.ok(findSecret({ cvv: '123' }));
});

test('a short value beside the name of a secret key is found', () => {
  // Too short and too even for the search for random text, so only the name gives them away.
  for (const line of ['TAP_SECRET_KEY=abcdefgh1234', 'MOYASAR_SECRET_KEY: abcdef123456', 'secretKey="abcdefgh1234"', 'export X_SECRET-KEY=aaaaaabbbb11', 'TAP_SECRET=abcdefgh1234']) assert.equal(findSecret(line)?.kind, 'a credential', line);
});

// The keys are new in every run, so a few base64 keys are missed by chance: on average 17 of 6000, with a standard
// deviation of 4 (150 runs). The limit of 50 is 8 deviations above that, and a detector three times worse still fails.
// Keys in hex have a rule of their own and are never missed.
test('random keys are found in almost every shape', () => {
  const missed = { base64: 0, base64url: 0, hex: 0 };
  for (let i = 0; i < 2000; i += 1) for (const encoding of ['base64', 'base64url', 'hex'] as const) if (!findSecret(randomBytes(24).toString(encoding))) missed[encoding] += 1;
  assert.equal(missed.hex, 0, `${missed.hex} of 2000 in hex were missed`);
  assert.ok(missed.base64 + missed.base64url <= 50, `${missed.base64 + missed.base64url} of 6000 were missed`);
});

test('ordinary words, names and settings are let through', () => {
  const fine = [
    'How do I verify the webhook signature?', 'What is PAYMENT_WEBHOOK_URL and MOYASAR_SECRET_KEY for?', 'ambiguous_outcome', 'createMcpHandler with WebStandardStreamableHTTPServerTransport', 'secret: what is it?', 'where does the token go',
    'https://shop.example/webhooks/{provider}?order=order_123', 'app/api/orders/[reference]/return/route.ts', 'كيف أحفظ المفتاح السرّي؟', 'order_123', 'INV-2026-12-000123', '+966501234567', 'sk_test_…', 'MOYASAR_SECRET_KEY=<your key>', 'TAP_SECRET_KEY=process.env.TAP_SECRET_KEY',
    '2026-12-23T10:00:00.000Z', 'bridrail-fintech-checkout/dist/templates.min.js', 'authentication_error', 'amounts such as 15000 and 1000000000', 'Bearer token', 'openssl rand -hex 24',
  ];
  for (const text of fine) assert.equal(findSecret(text), undefined, text);
  // All that the server itself says has to pass its own check, or a model could not quote it back.
  for (const provider of fixtures.providers) for (const limit of [...provider.limitations, provider.name, ...provider.credentials.map(({ variable }) => variable)]) assert.equal(findSecret(limit), undefined, limit);
  for (const { nextStep } of fixtures.errors) assert.equal(findSecret(nextStep), undefined, nextStep);
});

test('a refused call repeats nothing and logs nothing', async (t) => {
  const written: string[] = [];
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) t.mock.method(console, name, (...parts: unknown[]) => void written.push(parts.join(' ')));
  const calls: [string, (secret: string) => unknown][] = [
    ['search_docs', (secret) => ({ query: `why does ${secret} fail` })], ['get_doc', (secret) => ({ slug: secret })], ['list_providers', (secret) => ({ country: secret })], ['get_provider', (secret) => ({ provider: secret })],
    ['generate_integration', (secret) => ({ task: 'refund', providers: [secret] })], ['validate_config', (secret) => ({ config: { providers: { tap: { credentials: { secretKey: secret } } } } })], ['validate_config', (secret) => ({ config: { [secret]: true } })],
    ['simulate_payment', (secret) => ({ amount: 100, currency: 'SAR', reference: secret })], ['simulate_payment', (secret) => ({ amount: 100, currency: 'SAR', cardNumber: secret })], ['explain_error', (secret) => ({ code: secret })], ['get_changelog', (secret) => ({ contains: secret })], ['get_changelog', (secret) => ({ [secret]: 'x' })],
  ];
  for (const [kind, secret] of Object.entries(secrets)) {
    for (const [tool, input] of calls) {
      const { isError, body, text } = await call(tool, input(secret));
      assert.ok(isError, `${tool} took ${kind}`);
      assert.equal(body.error.code, 'secret_refused', `${tool}, ${kind}`);
      assert.ok(!text.includes(secret) && !text.includes(secret.slice(0, 14)), `${tool} repeated ${kind}`);
      assert.match(body.error.nextStep, /without it/);
    }
    const { text } = await call(secret, {});
    assert.ok(text.includes('secret_refused') && !text.includes(secret), `the name of the tool, ${kind}`);
  }
  assert.deepEqual(written, []);
});

test('a real key in the environment is never used', async () => {
  const { forgetEnvironment } = await import('../src/sdk.ts');
  const environment: Record<string, string> = { PATH: '/bin', HOME: '/root', MOYASAR_SECRET_KEY: secrets['live key']!, PAYMENT_API_KEY: 'x', PAYMENT_RETURN_URL: 'https://real.example', AMAZON: 'stays', APS_ACCESS_CODE: 'x', GATEWAY_API_KEY: 'x' };
  forgetEnvironment(fixtures, environment);
  assert.deepEqual(Object.keys(environment).sort(), ['AMAZON', 'HOME', 'PATH']);
  // Even without that, what the server makes up comes first.
  process.env['MOYASAR_SECRET_KEY'] = secrets['live key']!;
  process.env['PAYMENT_RETURN_URL'] = 'https://real.example/return';
  try {
    const result = await ok('simulate_payment', { amount: 15000, currency: 'SAR', providers: ['moyasar'] });
    assert.equal(result.accepted, true, 'a live key would have been refused in the sandbox');
    assert.ok(!JSON.stringify(result).includes('real.example'));
  } finally {
    delete process.env['MOYASAR_SECRET_KEY'];
    delete process.env['PAYMENT_RETURN_URL'];
  }
});
