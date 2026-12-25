# When nobody knows whether money moved

`error.outcome === 'unknown'`, code `ambiguous_outcome`, exit code 3, or an order that is `unresolved`.

1. **Stop** everything that could send it again: retries, queue workers, a second provider, a button.
2. **Mark the order** as unresolved, and tell the customer not to pay again.
3. **Look,** in this order:
   - the webhook log: a payment that succeeded usually reports itself
   - `payments.retrieve(id)`, if there is an id
   - `payments.findByReference({ provider, reference })`, where the provider can be searched: MyFatoorah, Thawani and noon, and Paymob with `legacyApiKey`
   - the provider's dashboard, by a person
4. **Finding nothing proves nothing.** The request may still be on its way. Wait, and look again.
5. **Then** settle: paid if `isPaid(payment, order)`. If a person has confirmed that no payment exists, a new attempt with a **new** `idempotencyKey`. The old key goes on answering `ambiguous_outcome` for at least 30 days, on purpose.

For a refund: count it as sent until somebody has seen in the dashboard that it was not.

Show it offline:

```js file=unknown-outcome.mjs run
import assert from 'node:assert/strict';
import { Payments } from 'bridrail-fintech';

const payments = new Payments({ provider: 'mock' });
const lost = { amount: 15092, currency: 'SAR', reference: 'order_7', idempotencyKey: 'order_7/payment-1' }; // …92 gives no answer
for (let i = 0; i < 2; i += 1) {
  await assert.rejects(payments.create(lost), (error) => error.code === 'ambiguous_outcome' && error.outcome === 'unknown' && !error.retryable);
}
```

## Charged twice?

Find both payment ids, and check in the provider's dashboard that both were really taken. The usual causes: `create` for an order that already had a payment, after a restart or a day, when the key was forgotten; a retry around `create` without an `idempotencyKey`; a key made from the time or a random number; several servers without a shared `store`; code that tried another provider after a timeout. Fix the cause first. A person decides on the refund.
