# Webhooks

In a web framework, [`webhookRoute` or `webhookHandler`](frameworks.md) do all of this. Underneath:

```js
await payments.webhooks.handle({ provider, body, headers, url }, async (event) => {
  const order = await orders.find(event.payment?.reference);
  if (event.type === 'payment.succeeded' && isPaid(event.payment, order)) await fulfil(order);
});
```

- **`body` must be the raw bytes.** Parsing and re-serialising it breaks most signatures. In Express, use
  `express.raw()` on this route.
- **Pass `url`.** Paymob puts its signature in the query string.
- **Give each provider its own address,** such as `/webhooks/tap`, and pass the name as `provider`.
- **Answer 2xx only when `handle` returns.** Anything else makes the provider deliver again.
- **Match by `reference`.** It is your own order number. Ids can differ: Checkout.com's webhook names the payment, not
  the page that `create` returned.

`handle` runs your function once per event id and forgets the event if your function throws. A webhook without an id is known by
its content. Its memory is the same [`store`](stores.md) that holds idempotency keys, so several processes need a shared one. `webhooks.verify(input)` only verifies.

## What proves a webhook is genuine

| Provider | Proof | Covers amount and reference |
| --- | --- | --- |
| Tap | HMAC-SHA256 over chosen fields, with the secret key | not your reference, so the payment is read from Tap |
| PayTabs | HMAC-SHA256 over the body, with the server key | yes |
| HyperPay | AES-256-GCM: it decrypts with your key | yes |
| Paymob | HMAC-SHA512 over 20 fields | not your reference, so the payment is read from Paymob |
| Checkout.com | HMAC-SHA256 over the body | yes |
| Amazon Payment Services | SHA-256 or SHA-512 over all fields, with the response phrase | yes |
| Thawani | HMAC-SHA256 over the body and a timestamp | yes |
| MyFatoorah | HMAC-SHA256 over chosen fields | no, so the payment is read from MyFatoorah |
| iyzico | HMAC-SHA256 over chosen fields | no, so the payment is read from iyzico |
| Moyasar | A shared secret inside the body | no, so the payment is read from Moyasar |
| noon | HMAC-SHA512 over the order id, status and event | no, so the order is read from noon |
| Tabby | A header with a value you chose | no, so the payment is read from Tabby |
| Tamara | A token signed with HMAC-SHA256 | no, so the order is read from Tamara |
| ClickPay | HMAC-SHA256 over the body, with the server key. Assumed from PayTabs, whose platform it runs on | yes |
| Geidea | HMAC-SHA256 over chosen fields, with the API password | the amount and reference, and the order is read from Geidea for its state |
| Paylink | A bearer token of your own | no, so the invoice is read from Paylink |
| Al Rajhi Bank | A token of your own in the address; the bank signs nothing | no, so the payment is read from the bank |

**Why the reference matters.** Paymob adds the same signature to the address the customer returns to. A customer who paid
once could send those values to your webhook with the reference of another order for the same amount. Reading the payment
from the provider ends that. The conformance suite now checks every connector for it.

## The same webhook again

**Your function has to be safe to run twice.** `handle` ignores an event id that it has seen in the last 24 hours, or for as long
as `idempotencyTtlMs` says. After that the same webhook is handled again. Only Thawani's age is checked, and anything older than a
day is refused. noon and Geidea sign a time too, but it is not checked, because neither documents how late a delivery can be.

For MyFatoorah and iyzico the event id is made from what they sign. Their own references are not signed, so whoever holds one
genuine webhook could otherwise send it again and again under new ones.

What a late or repeated webhook says about the payment is still true: the payment is read from the provider wherever the signature
leaves something out, and refunds that are known here are added. An order that turns from unpaid to paid in one statement
(`UPDATE … WHERE status = 'open'`) is all it takes.

## Refunds

A genuine webhook about a refund is also written down for [`isPaid` and the total of refunds](safety.md#one-payment-one-total-of-refunds),
which is the only way to hear of one that was made in a provider's dashboard. PayTabs, ClickPay, HyperPay, MyFatoorah, Tap,
Checkout.com, Paymob and Amazon Payment Services send them.
