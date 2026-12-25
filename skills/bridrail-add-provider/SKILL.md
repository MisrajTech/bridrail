---
name: bridrail-add-provider
description: Use when someone wants to add or switch to another payment provider in a project that uses bridrail-fintech (Bridrail), such as Tap, Moyasar, HyperPay, PayTabs or Tabby, route mada or KWD to a certain provider, fall back when one is down, or connect a provider or local bank that the SDK does not have (إضافة مزوّد دفع، التبديل بين المزوّدين). Not for the first payment of a project (bridrail-integrate).
---

# Add or change a provider

First find out which of two jobs it is: `npx bridrail-fintech providers <id>`.

- **It is there** (Experimental): the work is configuration. Go on here.
- **It is not there, or Planned:** a connector has to be written. Read [connector.md](references/connector.md).

## Rules that are never broken

1. **Amounts are integers in minor units.** 15000 is SAR 150.00 and KWD 15.000. KWD, BHD, OMR, JOD and IQD have three decimals. Never compute money with floats.
2. **The order decides whether a payment is made, not the key.** Give every create, capture, void and refund an `idempotencyKey` made from the order. The SDK forgets it after 24 hours, and by default at every restart: then the same call pays or refunds a second time. So if the order has a `paymentId`, `retrieve` it first and lead the customer back to the same page. Create another only after `failed`, `canceled` or `expired`.
3. **After `error.outcome === 'unknown'` (`ambiguous_outcome`): no retry, no other provider.** Mark the order unresolved. Look first.
4. **Webhooks are verified on the raw bytes,** before any JSON parser.
5. **An order becomes paid only when `isPaid(payment, order)` is true,** in one place, and only from `open` or `unresolved`. The same write sets "to ship". A worker ships and clears it, and shipping is safe to repeat. A customer who comes back proves nothing.
6. **Record refunds with your own order,** before they are sent, and measure them against what was captured. Seven providers never report a refund, so the SDK does not see one made on the provider's own site.
7. **Money that does not fit the order goes to a person.** Another amount: the order becomes `unresolved`, nothing ships, nobody may pay again, and the webhook answers 200. A second payment for a paid order: on a refund list.
8. **No key in browser code, in the repository, in a log or in a chat.** Ask the person to set the variable, never for its value. If somebody pastes a key, do not use it and do not repeat it: tell them to revoke it at the provider and to set a new one themselves.
9. **Run the command line as `npx bridrail-fintech`,** in the project that has the package. Elsewhere `npx` downloads the newest version instead. Never `npx bridrail`: on npm that name is not this project's.

## Steps for a provider that is there

1. **Read what it needs.** `providers <id>` lists its variables, the fields it insists on with every payment, and its limits. The Bridrail MCP server's `get_provider` also has `knownIssues`. Tell the person about them.
2. **Compare with what the code sends.** The usual gaps are `customer.phone`, `billing`, `items` and `returnUrl`. Fill them from real data. Never make a value up to get past a check.
3. **Check `nextAction`.** Amazon Payment Services answers with `form` and HyperPay with `widget`. Code that only knows `redirect` fails there.
4. **Write the routing** if there is to be more than one: [routing.md](references/routing.md).
5. **Keep the old provider configured** until its last refund and its last webhook are over. A payment id names its provider, and refunds go back through it. Saved cards do not move.
6. **Tell the person** which variables to set and which webhook address to enter where.

## Prove it

```sh
npx bridrail-fintech doctor
npx bridrail-fintech simulate --amount 15000 --currency SAR --reference order_123 --payment-method mada --return-url https://shop.example/return --customer.first-name Noura --customer.last-name Example --customer.email noura@example.com --customer.phone +966500000000
```

`doctor` checks that the variables are set and well formed. `simulate` shows which provider is chosen, and a reason for each one that is not. Neither contacts anybody. Without the address and the customer, Tap and most others are ruled out. Repeat it for each currency and method that the shop uses, with the customer fields that the code really sends.

Run the sample in [routing.md](references/routing.md): it proves what failover does and what it does not. Then test the project's own code with the practice providers of `bridrail-fintech/testing` (Moyasar, Tap, PayTabs, ClickPay, Paylink and Tabby):

- the first provider refuses the connection: the second one is used
- the first provider takes the request and never answers: **nobody else is asked**, and the order is unresolved

Five failures in a row open the circuit breaker for 30 seconds, and then the provider is skipped without being asked. Make a new `Payments` for each test, or raise `health.failureThreshold` in it.

## Done when

- Both cases above are tests in the project.
- No code outside the SDK loops over providers.
- Payments made before the change can still be read and refunded.
- The person knows that the connector is Experimental, and that a payment, a refund and a webhook in the provider's own sandbox come next.
