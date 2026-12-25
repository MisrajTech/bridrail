<!--
PROPOSAL for the npm page of bridrail-fintech. The SDK is not changed: its own README stays as it is until the owner
decides. The package is on npm since 0.2.0 with the README of the SDK. Before this text is used for a later version:
  - https://rails.brdgpay.com has to answer, because npm needs full links;
  - the version, the sizes and the list of defects have to be read again.
The samples run against the packed 0.2.1: node .github/scripts/check-markdown.mjs --samples
-->

# bridrail-fintech

**One payment call in front of 17 payment providers in the Middle East, on your own server and with your own provider accounts.** This is the SDK of the open source project [Bridrail](https://rails.brdgpay.com/en), by BrdgPay.

> **Try it in a sandbox first.** All 17 connectors are Experimental. They pass their tests against prepared answers, and none has been run in a provider's sandbox by this project. Make a sandbox payment with your own test keys before you rely on one.

```sh
npm install bridrail-fintech
```

Node.js 20.19 or later. ES modules. Types included. No runtime dependencies. Server only: it needs your provider's secret keys.

## A payment

```js file=payment.mjs run
import { Payments, isPaid } from 'bridrail-fintech';

const payments = new Payments({ provider: 'mock' }); // offline, no account
const order = { reference: 'order-1001', amount: 15000, currency: 'SAR' }; // SAR 150.00

const created = await payments.create({
  ...order, returnUrl: 'https://shop.example/return', idempotencyKey: order.reference,
});
console.log(created.status, created.nextAction.type);

const current = await payments.retrieve(created.id);
console.log(current.status, isPaid(current, order));
```

```text
requires_action redirect
succeeded true
```

With a real provider, write `new Payments()` and set `PAYMENT_PROVIDER` and its keys in the environment. `npx bridrail-fintech providers tap` lists what one provider needs. `doctor` checks the keys, and `simulate` shows the request. Neither contacts a provider.

## Two providers

```js file=two-providers.mjs run
import { Payments } from 'bridrail-fintech';

const payments = new Payments({
  providers: {
    moyasar: { credentials: { secretKey: 'sk_test_example' } },
    tap: { credentials: { secretKey: 'sk_test_example' } },
  },
  routing: { rules: [{ when: { currency: 'KWD' }, providers: ['tap', 'moyasar'] }] },
});

const customer = { firstName: 'Noura', email: 'noura@example.com' };
for (const currency of ['SAR', 'KWD']) {
  const { candidates } = await payments.route({ amount: 15000, currency, reference: 'order-1002', returnUrl: 'https://shop.example/return', customer });
  console.log(currency, candidates.join(' then '));
}
```

```text
SAR moyasar then tap
KWD tap then moyasar
```

`route` contacts nobody. `create` goes on to the second provider only when the first has certainly not processed the payment. After a lost answer it throws `ambiguous_outcome` and asks nobody else.

## Providers

Moyasar, Tap Payments, PayTabs, HyperPay, MyFatoorah, Paymob, Checkout.com, iyzico, Thawani Pay, Amazon Payment Services, noon payments, Tabby, Tamara, ClickPay, Al Rajhi Bank, Geidea and Paylink. All are **Experimental**. The project is not affiliated with any of them, and none has endorsed it. [Countries, methods and limits](https://rails.brdgpay.com/en/providers)

## Money rules

1. Amounts are whole minor units. `15000` is SAR 150.00 and KWD 15.000.
2. Give every change an `idempotencyKey`. The default store is memory: it forgets on a restart. Use one that lasts in production.
3. After `ambiguous_outcome`, find out what happened. Do not try again, and do not switch provider.
4. Verify webhooks on the raw bytes.
5. Fulfil only when `isPaid(payment, order)` is true and you have not refunded the order.

## Known defects in 0.2.1

- PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani and Al Rajhi Bank go on calling a refunded payment paid. The SDK remembers the refunds that it made itself, in its store. Make refunds through the SDK, and use a store that lasts.

## What else is in the package

| Import | For |
| --- | --- |
| `bridrail-fintech/web` | Webhook routes for Next.js, Hono, Express, Fastify and others |
| `bridrail-fintech/connector`, `bridrail-fintech/testing` | Your own connector, and the suite that tests it |
| `bridrail-fintech/gateway`, `bridrail-fintech/agent` | REST for other languages, and MCP for agents, with limits, approvals and an audit log |

Write `npx bridrail-fintech` for the command, inside the project that has the package. Elsewhere `npx` downloads the newest version.

[Documentation](https://rails.brdgpay.com/en/docs/introduction), in English and [Arabic](https://rails.brdgpay.com/ar/docs/introduction). The checkout is a package of its own, `bridrail-fintech-checkout`.

Apache-2.0. Using this package does not make you compliant with PCI DSS or with a regulator's rules.
