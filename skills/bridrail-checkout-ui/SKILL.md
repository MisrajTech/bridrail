---
name: bridrail-checkout-ui
description: Use when someone wants a checkout page, a payment form, a pay button or an Arabic right-to-left checkout on a website with bridrail-fintech-checkout (Bridrail), wants to theme, place or repair the fr-checkout element or its React components, or names React, Next.js, Vue, Angular, Svelte or plain HTML together with paying (صفحة دفع، واجهة الدفع). Not for payments without a page (bridrail-integrate).
---

# Add the checkout

One route on the server, one element in the page. The browser gets an order number and nothing else.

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

## Steps

1. **Find out** the framework, where orders are kept, and whether the page is in Arabic, English or both.
2. **Check the currency.** Amounts are whole minor units, also with three decimals: 15000 is KWD 15.000 and IQD 15.000. Compare one price on the page with the shop's.
3. **Install both packages** from npm: `npm install bridrail-fintech bridrail-fintech-checkout`.
4. **Write the route.** With the Bridrail MCP server: `generate_integration` with `checkout-ui` and the framework. Without it: [server-route.md](references/server-route.md).
5. **Write `order` and `save` against the real database.** `save` returns `false` when the order changed since `was`. That is the lock that stops two servers from starting two payments. Do not skip it.
6. **Check whose order it is** in `order(id, request)` if order numbers can be guessed. `request` is absent when a webhook or a job asks.
7. **Do not ship in `save`.** When `status === 'paid' && before !== 'paid'`, write "to ship", the ids of `payment` and its amount in the same statement as the status. A worker ships and clears it. If `save` ships itself and the warehouse is down, the order is paid and nobody tries again. Put `paidAgain`, and every order that turns `unresolved`, on a list that a person reads, also in that statement.
8. **Put the element on the page** that `resultUrl` leads to. It shows the choice, the wait or the receipt. See [frontend.md](references/frontend.md).
9. **Add a job** that calls `checkout.settle(id)` every few minutes for orders that are `open`, `processing` or `unresolved` and have attempts.
10. **Set the Content-Security-Policy.** With the default `card: 'page'`, `script-src 'self'; style-src 'self'; connect-src 'self'` is enough. For `card: 'here'` read [frontend.md](references/frontend.md) first.

## Prove it

1. Run the sample in [server-route.md](references/server-route.md), then the same calls against the project's own route with `PAYMENT_PROVIDER=mock`: `session`, `pay`, `return`, `status`.
2. Look at the page in a browser, in Arabic and English, at 390 and 1440 pixels. The mock provider has no payment page to look at. For pages, declines and webhooks start the practice providers, which take no money:

   ```js
   // practice.mjs, in a process of its own. It plays Moyasar, Tap, PayTabs, ClickPay, Paylink, Tabby, HyperPay, Checkout.com, MyFatoorah, Paymob, Thawani and Tamara
   import { startSimulator } from 'bridrail-fintech/testing';
   await startSimulator(4700);
   ```

   ```js
   // In the shop, for this test only. Without the variable nothing is replaced
   import { simulatorFetch } from 'bridrail-fintech/testing';
   const practice = process.env.PAYMENT_SIMULATOR; // http://127.0.0.1:4700
   export const payments = new Payments({ ...(practice ? { fetch: simulatorFetch(practice) } : {}) });
   ```

   Set `PAYMENT_PROVIDER=moyasar` and `MOYASAR_SECRET_KEY=made-up`. The payment page then takes a practice card, or an outcome that you choose: paid, declined, the bank's question, a lost connection.

3. Press pay twice, come back with the back button, and open the order in two tabs. There has to be one payment. Then let the worker fail once: the order has to be shipped by the next run.
4. Check that the build of the browser code has no provider key and no import of `bridrail-fintech` or `bridrail-fintech-checkout/server`.

## Done when

- The order is shipped once by the worker, after `save` wrote that it turned paid.
- An order that is paid, refunded or `unresolved` offers no way to pay.
- The amount comes from `order` on the server.
- The person knows that a sandbox payment with their own account is still to be made, and that nobody has tested Apple Pay on a device or the page with a screen reader.

Do not say that using this makes a shop compliant with PCI DSS. Which questionnaire applies is for the acquirer or an assessor to say.
