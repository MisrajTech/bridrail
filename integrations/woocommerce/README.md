# Bridrail for WooCommerce

[العربية](README.ar.md) · Status: **Experimental**

A WordPress plugin. Customers pay on your provider's page, in the classic and the block checkout, and the order moves to *processing* once the provider confirms the amount.

## Install

1. Zip the folder `bridrail-for-woocommerce` and upload it under *Plugins*, or copy it to `wp-content/plugins`. Needs WordPress 6.5, WooCommerce 9, PHP 8.2 and MySQL or MariaDB.
2. Put the secrets in `wp-config.php`. The settings page takes them too, and then they are in the database:

```php
define( 'BRIDRAIL_URL', 'http://127.0.0.1:8080' );
define( 'BRIDRAIL_KEY', '…' );
define( 'BRIDRAIL_WEBHOOK_SECRET', '…' );
```

3. Switch it on under *WooCommerce, Settings, Payments, Bridrail*. For dinars and the Omani rial, set the shop to three decimals.

## The gateway

It runs beside your shop and holds the keys of your payment provider. In the `sdk` folder, `npm ci && npm run build` once, then:

```sh
export PAYMENT_PROVIDER=moyasar MOYASAR_SECRET_KEY=sk_test_… MOYASAR_WEBHOOK_SECRET=…
export GATEWAY_API_KEY=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_SECRET=$(openssl rand -hex 24)
export WEBHOOK_FORWARD_URL="https://shop.example/?wc-api=bridrail_webhook"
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

Orders have two more actions: *ask the provider now*, and, for an unresolved one, *I looked in the provider's dashboard, and no money moved*. For messages to your team, listen to the action `bridrail_attention`.

## Limits
Subscriptions and saved cards are not included. Removing the plugin keeps its two tables, because they say where money went.

## Test
`WP_ROOT=/path/to/a/throwaway/wordpress node woocommerce/tests/live.test.mjs`. Last run on 2026-12-24 with WordPress 7.2 and WooCommerce 11.4.0 from their source archives, on both order storages: 73 checks passed.

## Licence
The plugin is GPL-3.0-or-later, as WordPress plugins are. `lib/` is the Bridrail client and the shared money rules, Apache-2.0.
