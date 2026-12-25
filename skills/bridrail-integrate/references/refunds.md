# Refunds

**Your order is the record of what went back.** The SDK counts the refunds that it made itself, in its `store`, and `isPaid` is false after them. PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani and Al Rajhi never report a refund: there the SDK does not see one that was made on the provider's own site, or that a lost store has forgotten.

So:

1. Write the refund on the order **before** you send it, with a number of its own: 1, 2, … In one transaction that locks the order, or two refunds at once both fit.
2. Refuse it if all refunds that did not fail, together with this one, are more than **what was captured**. That can be less than the order: store `capturedAmount` when the order turns to paid.
3. Send it with `idempotencyKey: '<order>/refund-<number>'`.
4. Write down how it ended, in the one row with this number. Never write back a list that you read before the call: a refund that ended in between would be lost. `succeeded` means the money went back. `pending` is settled later: ask with `payments.retrieveRefund({ id, paymentId })` where the provider has it.
5. After `outcome: 'unknown'`, count it as sent. A person looks in the provider's dashboard. Never send it again.
6. A refunded order never becomes paid again, whatever `isPaid` says.
7. The same number again sends nothing. The key alone would not stop it: after a restart or a day the SDK has forgotten it.

```js file=refunds.mjs run
import assert from 'node:assert/strict';
import { isPaid, isPaymentError, Payments } from 'bridrail-fintech';

let payments = new Payments({ provider: 'mock' });
const order = { reference: 'order_123', amount: 15000, capturedAmount: 9000, currency: 'SAR', status: 'paid', refunds: [] }; // 9000 of the 15000 were captured
order.paidWith = [(await payments.create({ amount: 9000, currency: 'SAR', reference: 'order_123' })).id];

const returned = () => order.refunds.filter(({ status }) => status !== 'failed').reduce((sum, { amount }) => sum + amount, 0);
/** BEGIN; SELECT … FOR UPDATE; INSERT …; COMMIT */
function claim(number, amount) {
  const known = order.refunds.find((row) => row.number === number);
  if (known) return known;
  const left = order.capturedAmount - returned();
  if (!Number.isSafeInteger(amount) || amount <= 0 || amount > left) throw new Error(`Only ${left} of what was captured is left`);
  order.refunds.push({ number, amount, status: 'started' });
}
/** UPDATE refunds SET status = $3 WHERE reference = $1 AND number = $2 */
function finish(number, status) {
  order.refunds.find((row) => row.number === number).status = status;
  order.status = returned() >= order.capturedAmount ? 'refunded' : 'paid';
  return status;
}

async function refund(number, amount) {
  const known = claim(number, amount);
  if (known) return known.status === 'started' ? 'unknown' : known.status; // somebody is at it, or was cut off: look, do not send
  try {
    return finish(number, (await payments.refund({ paymentId: order.paidWith.at(-1), amount, idempotencyKey: `${order.reference}/refund-${number}` })).status);
  } catch (error) {
    const certain = isPaymentError(error) && error.outcome === 'not_processed' && error.code !== 'provider_error';
    finish(number, certain ? 'failed' : 'unknown');
    if (certain) throw error;
    return 'unknown';
  }
}

assert.deepEqual(await Promise.all([refund(1, 5000), refund(2, 3000)]), ['succeeded', 'succeeded']);
assert.deepEqual(order.refunds.map(({ status }) => status), ['succeeded', 'succeeded']);
await assert.rejects(refund(3, 1001), /Only 1000/);
payments = new Payments({ provider: 'mock' }); // a restart: the keys are gone, the order knows
assert.equal(await refund(1, 5000), 'succeeded');
assert.equal(order.refunds.length, 2);
assert.equal(await refund(3, 1000), 'succeeded');
assert.equal(order.status, 'refunded');
assert.equal(isPaid(await payments.retrieve(order.paidWith[0]), { amount: 9000, currency: 'SAR' }), false); // the SDK saw this refund. The order saw all three
```

Before you refund for a person, say the amount, the currency and the order, and get their yes. Paylink refunds only in its dashboard. Thawani and Al Rajhi return only the full amount.
