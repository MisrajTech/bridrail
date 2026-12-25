# Bridrail for OpenCart 4.1

[العربية](README.ar.md) · Status: **Experimental**

An extension for OpenCart 4.1. The customer pays on your provider's page. Payment, stock, status and history change in one database transaction.

## Install

```sh
sh integrations/opencart/build.sh bridrail.ocmod.zip
```

1. Upload the file under *Extensions, Installer*, then install and edit *Bridrail* under *Extensions, Payments*. Needs PHP 8.2 and MySQL or MariaDB.
2. The secrets can stay out of the database: `define('BRIDRAIL_URL', …)`, `BRIDRAIL_KEY` and `BRIDRAIL_WEBHOOK_SECRET` in both `config.php` files.
3. *Status once paid* has to differ from the status of new orders. For dinars and the Omani rial, give the currency three decimals.

## The gateway

It runs beside your shop and holds the keys of your payment provider. In the `sdk` folder, `npm ci && npm run build` once, then:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://shop.example/index.php?route=extension/bridrail/payment/bridrail.webhook"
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

The order page has a *Bridrail* tab with every attempt, every refund, and the buttons to refund and to ask now.

## Limits
OpenCart 3 has another structure and is not supported. Its own cron asks about open payments once an hour. The settings page shows an address that your server can call more often.

## Test
`OC_ROOT=… OC_DB='{…}' node opencart/tests/live.test.mjs`. Last run on 2026-12-24 with OpenCart 4.1.0.4, from the upload to the refund, over HTTP: 45 checks passed.

## Licence
GPL-3.0-or-later, like OpenCart. `system/library/client` and `system/library/shop` are Apache-2.0.
