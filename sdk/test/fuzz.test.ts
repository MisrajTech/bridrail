// Randomized checks with a fixed seed, so a failure can be repeated: FUZZ_SEED=7 FUZZ_ROUNDS=5000 npm test
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import mock from '../src/connectors/mock.ts';
import { operationNames, operations } from '../src/contract.ts';
import { Engine } from '../src/engine.ts';
import { currencyDigits, fromDecimal, isPaymentError, Payments, toDecimal } from '../src/index.ts';
import { McpServer } from '../src/mcp.ts';
import { OPERATOR } from '../src/policy.ts';
import { fakeFetch, type ConformanceFixture } from '../src/testing/index.ts';
import { fixtures as builtIn } from './fixtures.ts';

const rounds = Number(process.env['FUZZ_ROUNDS'] ?? 300);
let state = Number(process.env['FUZZ_SEED'] ?? 20261223);
/** Mulberry32. */
const random = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const below = (n: number) => Math.floor(random() * n);
const pick = <T>(list: readonly T[]): T => list[below(list.length)]!;
const directory = new URL('./fixtures/', import.meta.url);
const added = await Promise.all(readdirSync(directory).filter((file) => file.endsWith('.ts')).map(async (file) => ((await import(new URL(file, directory).href)) as { default: ConformanceFixture }).default));

describe('randomized: a changed webhook is refused or changes nothing', () => {
  for (const { connector, credentials, webhook } of [...builtIn, ...added]) {
    if (!webhook) continue;
    it(connector.id, async () => {
      const verify = async (body: string | Uint8Array, headers: Record<string, string>, url: string | undefined) => {
        const payments = new Payments({ provider: connector.id, credentials, connectors: [connector], fetch: fakeFetch(...(webhook.replies ?? [])), sleep: async () => {} });
        const { payment } = await payments.webhooks.verify({ body, headers, ...(url ? { url } : {}) });
        // Where the provider is asked again, the id that was asked for is not what matters: the answer is.
        const ids = connector.capabilities.webhook.verification === 'shared_secret_and_confirmed' ? [] : [payment?.id, payment?.transactionId];
        return payment && [...ids, payment.status, payment.amount, payment.currency, payment.reference];
      };
      const genuine = webhook.genuine(credentials);
      const headers = genuine.headers as Record<string, string>;
      const expected = await verify(genuine.body, headers, genuine.url);
      assert.ok(expected);
      const original = Buffer.from(genuine.body);
      let refused = 0;
      for (let round = 0; round < rounds; round += 1) {
        const body = Buffer.from(original);
        const at = below(body.length);
        const kind = below(3);
        const changed = kind === 0 ? (body[at] = below(256), body) : kind === 1 ? Buffer.concat([body.subarray(0, at), body.subarray(at + 1 + below(8))]) : Buffer.concat([body.subarray(0, at), Buffer.from(pick(['0', '9', '"', ',', '1e9', '-', '\u0000', ' ', '{"amount":1}'])), body.subarray(at)]);
        try {
          // An event that names no payment claims nothing.
          assert.deepEqual(await verify(changed, headers, genuine.url) ?? expected, expected, `believed ${changed.toString('latin1')}`);
        } catch (error) {
          if (!isPaymentError(error)) throw error;
          refused += 1;
        }
      }
      assert.ok(refused > 0);
    });
  }
});

describe('randomized: junk', () => {
  const junk = (depth = 0): unknown => {
    const kind = below(depth > 3 ? 7 : 9);
    if (kind === 7) return Array.from({ length: below(4) }, () => junk(depth + 1));
    if (kind === 8) return Object.fromEntries(Array.from({ length: below(5) }, () => [pick(['amount', 'currency', 'reference', 'paymentId', 'provider', '__proto__', 'constructor', 'customer', 'x']), junk(depth + 1)]));
    return [null, true, below(1e6) - 10, random() * 1e9, 'SAR', pick(['', '\u0000', '../../x', 'mock:', 'tap:chg_1', 'mock:e30', '4111111111111111', 'x'.repeat(5000), '‮أ']), Number.MAX_SAFE_INTEGER][kind];
  };
  it('never makes the engine fail in a way it does not explain, or MCP not answer', async () => {
    let created = 0;
    const counting = { ...mock, id: 'mock', create: async (...args: Parameters<typeof mock.create>) => { created += 1; return mock.create(...args); } };
    const engine = new Engine({ payments: new Payments({ provider: 'mock', connectors: [counting], sleep: async () => {} }) });
    const mcp = new McpServer(engine);
    for (let round = 0; round < rounds * 5; round += 1) {
      const name = pick(operationNames);
      const input = random() < 0.5 ? junk() : { ...operations[name].example, [pick(Object.keys(operations[name].input.properties ?? { x: 1 }).concat('x'))]: junk() };
      const before = created;
      try {
        await engine.call(name, input, OPERATOR);
        assert.ok(name === 'create_payment' || name === 'simulate_payment' || created === before, `${name} created a payment`);
      } catch (error) {
        assert.ok(isPaymentError(error), `${name} ${JSON.stringify(input)}: ${error instanceof Error ? error.stack : String(error)}`);
      }
      const message = random() < 0.5 ? junk() : { jsonrpc: '2.0', id: pick([1, 'a', null, undefined, {}]), method: pick(['tools/call', 'tools/list', 'initialize', 'x']), params: junk() };
      const answer = await mcp.handle(message, OPERATOR);
      if (answer) assert.equal(answer.message['jsonrpc'], '2.0');
    }
  });
  it('keeps every amount exact in every currency', () => {
    for (let round = 0; round < rounds * 10; round += 1) {
      const currency = pick(['SAR', 'AED', 'KWD', 'BHD', 'OMR', 'JOD', 'IQD', 'TND', 'EGP', 'TRY', 'USD', 'JPY']);
      const amount = random() < 0.5 ? below(1e5) : below(2 ** 53 / 1000);
      const text = toDecimal(amount, currency);
      assert.equal(fromDecimal(text, currency), amount, `${amount} ${currency} became ${text}`);
      assert.equal(text.split('.')[1]?.length ?? 0, currencyDigits(currency));
      // Providers also send JSON numbers. Up to a hundred billion they have to survive that too.
      if (amount < 1e13) assert.equal(fromDecimal(JSON.parse(text), currency), amount, `${amount} ${currency} as a number`);
    }
  });
});
