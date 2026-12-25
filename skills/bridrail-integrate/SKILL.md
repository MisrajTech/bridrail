---
name: bridrail-integrate
description: Use when someone asks to accept payments, charge a customer, take mada, KNET, Apple Pay or card payments, refund an order, reserve and capture money, or write server code that imports bridrail-fintech (Bridrail), for providers in the GCC and Middle East such as Moyasar, Tap, HyperPay, PayTabs, Tabby and Tamara, in English or Arabic (إضافة الدفع، استرداد مبلغ). Not for the look of a checkout page (bridrail-checkout-ui), webhook routes alone (bridrail-webhooks) or an error (bridrail-debug).
---

# Integrate payments

You add a payment to an existing project, prove it offline, and leave the keys to the person.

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

1. **Look at the project.** Which framework, where orders are kept, how it is tested, whether `bridrail-fintech` is in `package.json`. The SDK needs Node.js 20.19 or later and is ESM.
2. **Install** it from npm: `npm install --save-exact bridrail-fintech`.
3. **Choose the provider with the person.** `npx bridrail-fintech providers` lists them, and `providers <id>` shows variables, required fields and limits. Say that every connector is Experimental: tested against prepared answers, not in a provider's sandbox. Read [providers.md](references/providers.md) for the ones with open defects.
4. **Write the code.** With the Bridrail MCP server: `generate_integration` with `accept-payment`, `refund` or `authorize-capture`. Without it: copy the pattern of [payment-flow.md](references/payment-flow.md). Use the project's own orders, not the in-memory ones, and keep the conditions of each write: they stop double payments between servers.
5. **Take the amount from the order on the server,** never from the request of the browser. Check that the order belongs to the customer who asks.
6. **Handle the three kinds of `nextAction`:** `redirect`, `form` and `widget`. Then a change of provider changes no code.
7. **Add the webhook.** Customers close the page before they come back. Use `bridrail-webhooks`.
8. **Refunds:** read [refunds.md](references/refunds.md) before you write one.
9. **Tell the person** which variables to set, by name, and what was tested.

## Prove it

Everything here works offline with `PAYMENT_PROVIDER=mock`:

```sh
PAYMENT_PROVIDER=mock npx bridrail-fintech doctor
PAYMENT_PROVIDER=mock npx bridrail-fintech simulate --amount 15000 --currency SAR --reference order_123
```

The last two digits of an amount choose what the mock provider does. Write a test for each:

| Amount ends in | What happens | What the code has to do |
| --- | --- | --- |
| anything else | paid | ship once, also when it is asked twice |
| `01` | declined | let the customer try again, with a new key |
| `02` | held for review | wait, do not fulfil |
| `91` | provider not available | say so. Nothing was charged |
| `92` | no answer, `ambiguous_outcome` | mark as unresolved, send nothing more |

Then test what offline amounts do not show:

| Test | What has to happen |
| --- | --- |
| Pay is pressed, the server restarts, pay is pressed again | The same page, one payment |
| Pay is pressed on two servers at once | One payment |
| The warehouse is down when the order turns paid | Shipped by the next run of the worker |
| Another amount than the order's is paid | `unresolved`, on the list for people, not shipped |
| A second payment succeeds for a paid order | On the refund list, nothing ships twice |

Last, look for keys. This prints names of files and commits, never a line with a key in it:

```sh
P='(sk|egy_sk)_(live|test|sbox)_[A-Za-z0-9]{6}|_(KEY|TOKEN|SECRET|PASSWORD|PHRASE)["'"'"']?[[:space:]]*[=:][[:space:]]*["'"'"']?[A-Za-z0-9+/_-]{12}'
grep -rlE "$P" . --exclude-dir=node_modules --exclude-dir=.git
git log --all --format=%h -G"$P"
```

The first may only name files that Git ignores (`git check-ignore <file>`), the second nothing. If a commit shows up, the person revokes that key: taking it out of the last version is not enough.

## Done when

- The tests above pass, and you have shown their output.
- A repeated request makes no second payment, also after a restart and a day later, and a paid order cannot be paid again.
- No loop retries a payment, and no code picks another provider after an error.
- The person knows that a payment in the provider's own sandbox is still to be made. Do not call the integration ready for production.
