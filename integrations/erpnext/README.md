# Bridrail Payments for ERPNext

[العربية](README.ar.md) · Status: **Experimental**

A Frappe app. The link in a Payment Request leads to a page of your own site, and from there to your provider. A paid request becomes a Payment Entry in the same database transaction.

## Install

```sh
bench get-app /path/to/integrations/erpnext
bench --site your-site install-app bridrail_payments
```

1. Needs ERPNext 15 and the *Payments* app. Open *Bridrail Settings* and enter the gateway's address, key and webhook secret.
2. Create a *Payment Gateway Account* for the gateway *Bridrail*. Its account is best a clearing account: what the provider owes you until it pays out.
3. Make a Payment Request from an invoice or an order as usual.

## The gateway

It runs beside your site and holds the keys of your payment provider. In the `sdk` folder, `npm ci && npm run build` once, then:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://erp.example/api/method/bridrail_payments.api.webhook"
node dist/cli.js serve --port 8080
```

`PAYMENT_PROVIDER=mock` needs no account and moves no money. Only `/v1/webhooks/<provider>` of the gateway has to be public.

## What happens when something goes wrong

| | |
| --- | --- |
| The answer to a payment is lost | The same request is sent again with the same key, for 23 hours. The gateway returns the first result |
| The provider gave no answer | The payment is unresolved. Nothing new is started until a webhook settles it, or a person says that they looked in the provider's dashboard |
| The customer pays another amount, or pays twice | The order is not shipped for it, and somebody is told |
| The answer to a refund is lost | Nothing else is returned until it is confirmed. A repeat carries the same key |

*Bridrail Payment* lists every attempt and refund, with buttons to refund and to ask now. A refund drafts a journal entry, which your accountant links to a credit note. The report *Bridrail Reconciliation* puts your records, the provider and the books next to each other.

The amount always comes from the document, never from the link. To sell something other than a Payment Request, name a function for it in the hook `bridrail_amount`.

## Limits
Tested on version 15. Version 16 needs Python 3.14 and was only compared by reading its source. Fees and payouts are not booked: see [`generic`](../generic/README.md).

## Test
`FR_BENCH=… FR_SITE=… node erpnext/tests/live.test.mjs`. Last run on 2026-12-24 with ERPNext 15.129.3: 26 checks passed.

## Licence
GPL-3.0-or-later, like ERPNext. `lib/bridrail` is Apache-2.0.
