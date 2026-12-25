# Routing and failover

With no rules, `PAYMENT_PROVIDER=moyasar,tap` is the order of preference. For more, pass `routing` to `new Payments`, or put it in `bridrail.config.json` for the command line and the gateway. Credentials stay in the environment.

This runs offline, against the practice providers:

```js file=failover.mjs run
import assert from 'node:assert/strict';
import { Payments } from 'bridrail-fintech';
import { startSimulator } from 'bridrail-fintech/testing';

const practice = await startSimulator(); // stands in for Moyasar, Tap and four others. No money, no account
let problem;
const asked = [];
const fetch = async (url, init) => {
  const { host } = new URL(url);
  asked.push(host);
  if (problem && host === 'api.moyasar.com') throw Object.assign(new TypeError('fetch failed'), { cause: { code: problem } });
  return practice.fetch(url, init);
};
const credentials = { secretKey: 'made-up' }; // made up. In a project the environment has the keys
const payments = new Payments({
  providers: { moyasar: { credentials }, tap: { credentials } }, fetch,
  routing: { rules: [{ name: 'mada', when: { currency: 'SAR', paymentMethod: 'mada' }, providers: ['moyasar', 'tap'] }] },
});
const order = (reference) => ({ amount: 15000, currency: 'SAR', paymentMethod: 'mada', reference, idempotencyKey: reference, returnUrl: 'https://shop.example/return', customer: { firstName: 'Noura', email: 'noura@example.com' } });

assert.deepEqual((await payments.route(order('a'))).candidates, ['moyasar', 'tap']);
assert.equal((await payments.create(order('a'))).provider, 'moyasar');

problem = 'ECONNREFUSED'; // never reached: the next one is safe
assert.equal((await payments.create(order('b'))).provider, 'tap');

problem = 'ECONNRESET'; // may have arrived: nobody else is asked
asked.length = 0;
await assert.rejects(payments.create(order('c')), { code: 'ambiguous_outcome', outcome: 'unknown' });
assert.deepEqual(asked, ['api.moyasar.com']);
await practice.close();
```

## What to know

- **The first rule that matches decides.** If none of its providers can take the payment, it fails with `no_route` and does not go on to the next rule. Put narrow rules before wide ones.
- **Give every rule with `minAmount` or `maxAmount` a `currency`.** 50000 is SAR 500.00 and KWD 50.000.
- **Strategies:** `priority` (default), `weighted` (by the order's reference, not by chance), `cost` (from `fees` that you enter; the SDK guesses none), `latency` (measured by this process).
- **Only two failures move on:** the provider could not be reached, or it answered 429. A decline is final. So is a refused key: `authentication_error` stops the payment even if the next provider is well. Set an alert on it.
- **The circuit breaker** pauses a provider for 30 seconds after five technical failures in a row, in this process only. Tests that break a provider on purpose reach five quickly, and then it is skipped without being asked: use a new `Payments` for each test. Do not rely on it alone.
- **A provider drops out of the route** when a field that it needs is missing. `payments.route(request)` gives the reason in `excluded`.

The Bridrail MCP server's `validate_config` finds misspelt settings, which the SDK ignores without a word, and rules that leave no provider. Send it no credentials.
