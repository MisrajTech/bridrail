# Bridrail for Medusa v2

[العربية](README.ar.md) · Status: **Experimental**

A payment provider for Medusa's payment module. The SDK runs inside your Medusa server, so there is no gateway to run.

## Install

This provider is not on npm. In this folder run `npm install && npm run build && npm pack`, then install the file in your Medusa project, with `bridrail-fintech` from npm.

```ts
// medusa-config.ts
modules: [
  { resolve: '@medusajs/medusa/payment', options: { providers: [
    { resolve: 'medusa-payment-bridrail', id: 'bridrail', options: { returnUrl: 'https://shop.example/checkout/return' } },
  ] } },
]
```

The keys of your provider come from the environment, such as `MOYASAR_SECRET_KEY`. In production set `payments: { store: … }` to a store that lasts, as the SDK's documentation describes. Enter `https://your-medusa/hooks/payment/bridrail_bridrail` as the webhook address in the provider's dashboard, or set `backendUrl` for providers that take it with each payment.

In your storefront, send the customer to `session.data.next`, and complete the cart on the page behind `returnUrl`.

## What happens when something goes wrong

| | |
| --- | --- |
| The answer to a payment is lost | The same request is sent again with the same key, for 23 hours. The gateway returns the first result |
| The provider gave no answer | The payment is unresolved. Nothing new is started until a webhook settles it, or a person says that they looked in the provider's dashboard |
| The customer pays another amount, or pays twice | The order is not shipped for it, and somebody is told |
| The answer to a refund is lost | Nothing else is returned until it is confirmed. A repeat carries the same key |

| Option | |
| --- | --- |
| `returnUrl` | Where the customer lands. `payment_session_id` is added |
| `provider` | Needed when several are configured. Add the module once for each, with its own `id` |
| `capture` | `later` leaves reserved money to the Medusa admin. Default `now` |
| `backendUrl` | The public address of your Medusa server |

## Limits
Paymob signs its webhook in the address, which Medusa does not hand on, so its webhooks cannot be checked here. For a refund that got no answer, a repeat is recognised by what the provider says it has returned.

## Test
`DB_HOST=… DB_PORT=… DB_USERNAME=… DB_PASSWORD=… npm test`, with an empty database named `medusa-payment-integration-1`. Last run on 2026-12-24 inside Medusa 2.25.3's own payment module: 7 tests passed. A whole Medusa shop with a storefront was not run.

## Licence
Apache-2.0.
