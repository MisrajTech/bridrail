---
name: bridrail-webhooks
description: Use when someone wants to receive payment webhooks or notifications with bridrail-fintech (Bridrail) in Next.js, Express, Hono, Fastify, NestJS or node:http, gets invalid_webhook or a signature that does not match, sees an order fulfilled twice or never, or asks where a provider's webhook secret or address goes (إشعارات webhook). Not for the whole payment flow (bridrail-integrate).
---

# Receive webhooks

A webhook is a request from a stranger until its proof is checked on the exact bytes that arrived.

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

1. **Find what reads the body today.** A JSON parser in front of the route is the usual reason for `invalid_webhook`.
2. **Give each provider its own address,** such as `/webhooks/tap`. The SDK takes the provider from the last part of the path.
3. **Write the route** with `webhookRoute` (web `Request`) or `webhookHandler` (Node) from `bridrail-fintech/web`: [routes.md](references/routes.md). With the Bridrail MCP server: `generate_integration` with `webhooks`.
4. **Settle in one function** that the return page uses too: find the order by `event.payment.reference`, check `isPaid(event.payment, order)`, and turn the order to paid and "to ship" in **one** statement, only from `open` or `unresolved`. Do not ship here: if shipping failed after that statement, the next delivery would find a paid order and do nothing. A worker ships what is on the list.
5. **Know the ways out of the handler.** No such order, or the database is down: throw, and the provider delivers again. Another amount, or a second payment for a paid order: write it down for a person and return, because a new delivery changes nothing.
6. **Name the variables** for the secret. `npx bridrail-fintech providers <id>` lists them. The person sets them, and enters the address in the dashboard where the provider wants it there.
7. **Read [proof.md](references/proof.md)** for your provider. Four of them have something to watch.

## Prove it

Run the sample in [routes.md](references/routes.md) first. Then test the project's own route with `signMockWebhook` from `bridrail-fintech/testing`:

| Test | Expected |
| --- | --- |
| A genuine event | 200, and the order is paid and on the list to ship |
| The same event again | 200, and nothing new happens |
| The same payment with another event id | 200, and nothing new happens |
| One byte of the body changed | 401, and nothing happens |
| No signature | 401 |
| A genuine event for another amount, smaller or larger | 200, the order is `unresolved` and not shipped, nobody can pay it again, and a person is told |
| A second payment for a paid order | 200, nothing ships, and it is on the refund list |
| A payment for a canceled or shipped order | 200, the status stays, and a person is told if it is another payment |
| The database is down | 500, and the next delivery is handled |
| The warehouse is down | 200, and the worker ships it later, once |

Send the raw text in the tests, not an object that a library serialises again.

## Done when

- All these tests pass.
- Turning an order to paid is one conditional write in the database, so that two deliveries at once cannot both do it. The SDK remembers event ids for a day and in one process only.
- A job asks `payments.retrieve(id)` for orders that stay open. Webhooks get lost.
- The person knows that no webhook of a real provider has been received by this project yet.
