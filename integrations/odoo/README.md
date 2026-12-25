# Payment Provider: Bridrail, for Odoo 20

[العربية](README.ar.md) · Status: **Experimental**

An Odoo module. Customers pay invoices, orders and payment links on your provider's page. Payments, captures and refunds are Odoo's own transactions.

## Install

```sh
./odoo-bin -d your-database --addons-path addons,/path/to/integrations/odoo -i payment_bridrail
```

Open *Payment Providers, Bridrail*, enter the gateway's address, key and webhook secret, and press *Check the gateway*. *Card* leads to the provider's whole page. The other payment methods lead straight to one way to pay: switch on those your provider offers.

## The gateway

It runs beside your Odoo and holds the keys of your payment provider. In the `sdk` folder, `npm ci && npm run build` once, then:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://odoo.example/payment/bridrail/webhook"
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

Every ten minutes a scheduled action asks about payments that are still open. A refund made in the provider's dashboard is taken over into Odoo if its webhook arrives.

## Limits
Odoo 20 only: its payment engine is another one than Odoo 19's. Saved cards are not included. A customer who pays two transactions for one order has paid twice, and Odoo books both.

## Test
`node testing/run.mjs --provider moyasar -- odoo-bin -d test -i payment_bridrail --test-tags /payment_bridrail --stop-after-init`. Last run on 2026-12-24 with Odoo 20.0, together with Sales and Accounting: 20 tests passed.

## Licence
LGPL-3, like Odoo's own payment modules. `lib/bridrail` is Apache-2.0.
