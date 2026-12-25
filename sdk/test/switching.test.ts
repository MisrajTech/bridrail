// The promise of the library: another provider is another configuration, and nothing else.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { environmentVariable } from '../src/client.ts';
import { Payments, isPaid } from '../src/index.ts';
import { fakeFetch } from '../src/testing/index.ts';
import * as fx from './fixtures.ts';
import noon from './fixtures/noon.ts';

/** A shop's whole payment logic. It is the same function for every provider below. */
async function shop(open: () => Payments) {
  const order = { amount: 15000, currency: 'SAR', reference: 'order-123' };
  const started = await open().create({
    ...order, returnUrl: 'https://shop.example/return', webhookUrl: 'https://shop.example/webhooks',
    customer: { firstName: 'Noura', lastName: 'Alqahtani', email: 'noura@example.com', phone: '+966501234567' }, billing: { line1: 'King Fahd Road', city: 'Riyadh', country: 'SA' },
  });
  const sendCustomerTo = started.nextAction!.type;
  const finished = await open().retrieve(started.id);
  if (!isPaid(finished, order)) return { sendCustomerTo, fulfilled: false };
  const refund = await open().refund({ paymentId: finished.transactionId!, amount: 15000, idempotencyKey: 'refund-1' });
  return { sendCustomerTo, fulfilled: true, refund: refund.status };
}

describe('switching providers', () => {
  const expected = { moyasar: 'redirect', tap: 'redirect', paytabs: 'redirect', hyperpay: 'widget', aps: 'form', noon: 'redirect' };
  for (const [id, sendCustomerTo] of Object.entries(expected)) {
    it(`runs the same shop on ${id} by changing only the environment`, async (t) => {
      const fixture = [...fx.fixtures, noon].find(({ connector }) => connector.id === id)!;
      const environment: Record<string, string> = { PAYMENT_PROVIDER: id };
      for (const [name, value] of Object.entries(fixture.credentials)) environment[environmentVariable(id, name)] = value!;
      Object.assign(process.env, environment);
      t.after(() => { for (const name of Object.keys(environment)) delete process.env[name]; });

      // `transactionId` can be the provider's payment rather than its page, so Moyasar answers with that.
      const paid = fixture.retrieved.succeeded;
      const again = id === 'moyasar' ? [{ json: { id: 'b6c0f8a2-1111-4222-8333-444455556666', status: 'paid', amount: 15000, refunded: 0, currency: 'SAR' } }] : paid;
      const fetch = fakeFetch(...fixture.created, ...paid, ...again, ...fixture.refunded!);
      // A new client each time: nothing is remembered between the steps but the payment id.
      const result = await shop(() => new Payments({ provider: process.env['PAYMENT_PROVIDER'], fetch }));
      assert.equal(result.sendCustomerTo, sendCustomerTo);
      assert.equal(result.fulfilled, true);
      assert.ok(['succeeded', 'pending'].includes(result.refund!));
    });
  }
  it('still finds a payment made with the old provider after switching', async () => {
    const providers = { tap: { credentials: fx.tapFixture.credentials }, moyasar: { credentials: fx.moyasarFixture.credentials } };
    const payments = new Payments({ providers, fetch: fakeFetch(...fx.moyasarFixture.retrieved.succeeded) });
    assert.equal((await payments.retrieve('moyasar:inv_inv-1')).provider, 'moyasar');
  });
});
