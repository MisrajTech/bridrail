import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { operationNames, operations, paymentMethods, paymentStatuses, refundStatuses, type OperationDefinition } from '../src/contract.ts';
import { validate, type Schema } from '../src/schema.ts';
import type { ChargeSavedCardRequest, CreatePaymentRequest, PaymentMethod, PaymentStatus, RefundRequest, RefundStatus } from '../src/types.ts';

// Compile-time: `npm run typecheck` fails when a list in the contract misses a member of the type.
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const complete: [Exact<PaymentMethod, (typeof paymentMethods)[number]>, Exact<PaymentStatus, (typeof paymentStatuses)[number]>, Exact<RefundStatus, (typeof refundStatuses)[number]>] = [true, true, true];
// The same for request fields: this object has to name each one, and the test compares it with the schema.
const fields = {
  create_payment: { amount: 1, currency: 1, reference: 1, description: 1, returnUrl: 1, cancelUrl: 1, webhookUrl: 1, locale: 1, country: 1, paymentMethod: 1, capture: 1, customer: 1, billing: 1, shipping: 1, items: 1, taxAmount: 1, shippingAmount: 1, saveCard: 1, cardToken: 1, cardForm: 1, provider: 1, idempotencyKey: 1, providerOptions: 1 } satisfies Record<keyof CreatePaymentRequest, 1>,
  refund_payment: { paymentId: 1, amount: 1, currency: 1, idempotencyKey: 1, reason: 1 } satisfies Record<keyof RefundRequest, 1>,
  charge_saved_card: { token: 1, amount: 1, currency: 1, reference: 1, description: 1, returnUrl: 1, customer: 1, idempotencyKey: 1 } satisfies Record<keyof ChargeSavedCardRequest, 1>,
};

describe('contract', () => {
  it('has the same fields as the SDK types', () => {
    assert.deepEqual(complete, [true, true, true]);
    for (const [name, expected] of Object.entries(fields)) {
      const known = Object.keys(operations[name as keyof typeof fields].input.properties!).filter((field) => field !== 'approval');
      assert.deepEqual(known.sort(), Object.keys(expected).sort(), name);
    }
  });
  it('has a valid example, a description for every input and no open inputs', () => {
    const described = (schema: Schema, path: string): void => {
      for (const [field, property] of Object.entries(schema.properties ?? {})) {
        assert.ok(property.description || property.properties, `${path}.${field} has no description`);
        described(property, `${path}.${field}`);
      }
    };
    for (const name of operationNames) {
      const { input, example } = operations[name];
      assert.deepEqual(validate(input, example), [], name);
      assert.equal(input.additionalProperties, false, name);
      described(input, name);
    }
  });
  it('gives every operation a route of its own that fills in its path', () => {
    const routes = operationNames.map((name) => `${operations[name].http.method} ${operations[name].http.path.replace(/\{\w+\}/g, '{}')}`);
    assert.equal(new Set(routes).size, operationNames.length);
    for (const name of operationNames) {
      const { http, input }: OperationDefinition = operations[name];
      for (const [, field] of http.path.matchAll(/\{(\w+)\}/g)) assert.ok(input.required?.includes(field!), `${name} ${field}`);
    }
  });
});

describe('schema validation', () => {
  const schema: Schema = { type: 'object', additionalProperties: false, required: ['a'], properties: {
    a: { type: 'integer', minimum: 1, maximum: 9 }, b: { type: 'string', minLength: 1, maxLength: 3, pattern: '^[a-z]*$' }, c: { type: 'string', enum: ['x', 'y'] },
    d: { type: 'array', maxItems: 2, items: { type: 'boolean' } }, e: { type: 'object', additionalProperties: { type: 'number' } }, f: {},
  } };
  const first = (value: unknown) => { const [issue] = validate(schema, value); return issue && `${issue.path} ${issue.message}`; };
  it('accepts what fits', () => assert.deepEqual(validate(schema, { a: 9, b: 'abc', c: 'y', d: [true, false], e: { any: 1.5 }, f: null }), []));
  for (const [value, message] of [
    [{}, 'a is required'], [null, '(input) must be an object'], [[], '(input) must be an object'], [{ a: 0 }, 'a must be at least 1'], [{ a: 10 }, 'a must be at most 9'], [{ a: 1.5 }, 'a must be a whole number'],
    [{ a: '1' }, 'a must be a number'], [{ a: NaN }, 'a must be a number'], [{ a: 2 ** 53 }, 'a must be a whole number'], [{ a: 1, b: '' }, 'b must not be empty'], [{ a: 1, b: 'abcd' }, 'b must have at most 3 characters'], [{ a: 1, b: 'A' }, 'b must match ^[a-z]*$'],
    [{ a: 1, b: 1 }, 'b must be text'], [{ a: 1, c: 'z' }, 'c must be one of x, y'], [{ a: 1, d: [1] }, 'd[0] must be true or false'], [{ a: 1, d: [true, true, true] }, 'd must have at most 2 entries'], [{ a: 1, d: {} }, 'd must be a list'],
    [{ a: 1, e: { any: 'x' } }, 'e.any must be a number'], [{ a: 1, z: 1 }, 'z is not known here. Known: a, b, c, d, e, f'], [JSON.parse('{"a":1,"__proto__":1}'), '__proto__ is not known here. Known: a, b, c, d, e, f'], [{ a: 1, toString: 'x' }, 'toString is not known here. Known: a, b, c, d, e, f'],
  ] as const) it(`refuses ${JSON.stringify(value)}`, () => assert.equal(first(value), message));
});
