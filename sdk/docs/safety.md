# Not charging twice

## What each failure means

| What happened | `code` | `outcome` | What the library does |
| --- | --- | --- | --- |
| The provider could not be reached | `provider_unavailable` | `not_processed` | Retries, then the next provider |
| It answered 429 | `rate_limited` | `not_processed` | Waits up to 5 seconds, retries, then the next provider |
| It refused the credentials (401, 403) | `authentication_error` | `not_processed` | Stops. Another provider is not tried, so that a revoked key is noticed: alert on this code |
| It refused the request | `invalid_request`, `declined` | `not_processed` | Stops |
| No answer, a dropped connection, HTTP 5xx, or an unreadable answer or one without an id to a change | `ambiguous_outcome` | `unknown` | Looks for the payment, then stops |
| The same to a status check | `provider_unavailable` | `not_processed` | Retries |

After `ambiguous_outcome` on `create`:

1. If the provider ignores repeats that carry the same key (Tap), the same request is sent again: up to `maxRetries` times
   (2) while less than `timeoutMs` (20 seconds) has passed, as after a dropped connection, and **once more after a timeout**. A
   customer waits for two timeouts at most. The same holds for Tap's other changes, for Checkout.com's capture, void and
   refund, and for Moyasar's saved cards.
2. Otherwise, if it can search by reference (MyFatoorah, Thawani, noon, and Paymob with `legacyApiKey`), it is asked. A
   payment with the same amount and currency that was paid, or that the customer can still use, is returned as if nothing had
   gone wrong. MyFatoorah does not repeat the address of an unpaid page, so there an unpaid payment is found and still ends in
   the error. Paymob has nothing to find until the customer tries to pay.
3. Otherwise you get the error. **Finding nothing does not lead to another try**: a request can still be on its way.

What to do with it: wait, look in the provider's dashboard or wait for its webhook, and only then start again with a
new `idempotencyKey`. For a refund there is one step more: [see below](#one-payment-one-total-of-refunds).

A hosted checkout is forgiving here. If its answer is lost, no customer ever saw that payment page. A lost answer to a
capture, a refund or a saved-card charge is where the money is.

## Idempotency keys

Pass one with every change, made from something that stays the same when your code runs again:

```js
create({ …, idempotencyKey: order.reference })
refund({ …, idempotencyKey: `${order.reference}/refund-1` })
```

| The key was used before, and | You get |
| --- | --- |
| it succeeded | the first result |
| it is still running | `idempotency_in_progress` |
| it failed without effect | a new attempt |
| it ended in `ambiguous_outcome` | `ambiguous_outcome` again, for at least 30 days |
| the request was different | `idempotency_conflict` |

Without a key, two identical SDK calls are two payments. Through MCP, REST and the command line the `reference` is the key
unless you pass one: see [agents.md](agents.md#the-same-request-twice).

**The default store is this process's memory.** It forgets everything when the process ends, and the oldest finished keys
when there are more than 50,000. The checkout does not pay twice even with that, because it writes each try on your own order
first. For real money pass one that lasts: a file, PostgreSQL and Redis are one line each in [stores.md](stores.md). In
production Bridrail warns once when it has only its memory. Records contain the payment as returned, including saved-card
tokens, so protect the store like your database.

The library cannot make a refund idempotent at a provider that has no such feature. There, the key protects you from
your own repeats, not from a request the provider processed and failed to confirm.

## One payment, one total of refunds

A payment can have two ids, `id` and `transactionId`, and can be refunded by an application, an operator and an agent. Before a
refund is sent, its amount is written into one book for that payment, in one step with the question whether there is room for
it. So all refunds together never come to more than was paid, whichever id is used and whoever asks, also at once and on
several servers that share a `store`.

| What came of it | In the book |
| --- | --- |
| The provider took it, `succeeded` or `pending` | Counts as returned |
| The provider refused it, or was never reached | Taken out again |
| No clear answer (`ambiguous_outcome`, or `unknown`) | **Counts as returned until somebody knows better** |
| A webhook, or `retrieveRefund`, says that it failed | Taken out again |
| A webhook reports one that was made in the provider's dashboard | Added |

After a lost answer a refund under a new key is refused too, if there is no room for both. Look in the provider's dashboard, then
write down what you found:

```js
await payments.resolveRefund({ paymentId, happened: false });   // makes room: refund again with a new idempotencyKey
await payments.resolveRefund({ paymentId, happened: true });    // it is a refund like any other
```

On the command line: `bridrail-fintech resolve-refund <payment id> --happened no`, with the `--state` of the gateway.

**`isPaid` after a refund.** PayTabs, ClickPay, HyperPay, MyFatoorah, iyzico, Thawani and Al Rajhi go on calling a refunded
payment paid (`capabilities.reportsRefunds: false`). `retrieve`, `findByReference` and webhooks therefore add what is in the book:
the status becomes `partially_refunded` or `refunded`, `amountRefunded` is set, and `isPaid` is false. Where a refund was sent
without an answer, the status at these providers is `unknown`, because nobody can tell.

What this cannot know: a refund made in the dashboard of iyzico, Thawani or Al Rajhi, or in any dashboard whose webhook does not
come here; and anything that happened before a `store` in memory was lost. Record refunds with your order as well. Voiding a
payment that was already taken gives money back too, and is counted like a full refund. The book is kept for 400 days.

A partial refund of the same amount under both ids of a payment is two refunds, as long as there is room: a repeat is recognised
by its key. Without a key, always use the same id.

## Statuses

`requires_action` → `processing` → `authorized` → `succeeded` → `partially_refunded` → `refunded`, or an end in
`failed`, `canceled`, `expired` or `voided`.

`unknown` means the provider said something this library cannot read safely. Do not fulfil, do not charge again.
Capture, void and refund refuse to run on it.

Use `isPaid(payment, order)` rather than comparing the status yourself. It also checks the amount, the currency and that nothing
went back. It judges the payment you give it and asks nobody, so retrieve the payment first.

## Card data

Card numbers go from the customer's browser to the provider. A request that contains one is refused before anything is
sent, in a field named like a card and in every other text: descriptions, names, addresses, items, reasons. In `reference`, ids
and keys, only a value that is nothing but a card number counts, because a number of your own can look like one by chance: put a
letter in front of it, such as `order-4111…`. Addresses of pages are not searched. This keeps raw card data off your server; it does not decide your PCI DSS scope, which depends on your whole
setup and is for your acquirer or assessor to confirm.

## What does not move between providers

- **Saved cards.** A token works only with the provider that issued it. Moving cards takes an agreement between the two
  providers, or asking customers again.
- **Refunds.** They go through the provider that took the payment. Keep the old one configured until its refund period
  is over.
- **Merchant accounts.** Each provider signs you up separately, with its own documents, countries, settlement and rules
  for methods such as mada or KNET.
- **Testing.** A successful sandbox payment with one provider says nothing about another.
