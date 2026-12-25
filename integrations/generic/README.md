# For any system

[العربية](README.ar.md) · Tools: **Experimental** · Accounting connections: **recipes**

Your ERP or accounting software is not a shop: it only wants to know what happened to money. This kit tells it, once and in balance.

```
provider → gateway → relay → your shop (the same signed bytes)
                          → your accounting system, or journal.csv
```

## The relay

Node.js 22, no packages. Copy `relay.config.example.json` to `relay.config.json`, enter the numbers of your accounts, and point the gateway's `WEBHOOK_FORWARD_URL` to it:

```sh
BRIDRAIL_URL=http://127.0.0.1:8080 BRIDRAIL_KEY=… WEBHOOK_FORWARD_SECRET=… node generic/relay.mjs
```

It checks the signature on the raw bytes, passes them on to every address in `forward`, asks the gateway what is true, and writes the entry. What was delivered is on disk before the gateway hears "done". If one place refuses, the provider delivers again, and only that place is asked again.

| `books` | |
| --- | --- |
| `json` | The entry as it is, with `Idempotency-Key`. For a middleware of yours, SAP, NetSuite, Dynamics, Wafeq, Make or Zapier |
| `zohoBooks`, `xero` | A draft journal |
| `quickBooks` | A journal entry |
| `"csv": "journal.csv"` | For import by hand, for example in Qoyod or Daftra |

The shapes for Zoho Books, Xero and QuickBooks Online come from their references of 2026-12-24. None has been sent to a real account.

## The entries

`journal.mjs` has `payment`, `refund`, `fee` and `settlement`. Fees and payouts are in no webhook: read your provider's statement and call the last two. The id of an entry never changes, so the receiver can refuse a second one.

## The rest

| | |
| --- | --- |
| `embed/` | Your payment page in any site with one script tag, and in an app's WebView. The provider's page is never framed |
| `n8n/` | A workflow to import. Its signature check is tested. The whole workflow was not run inside n8n |
| `postman/` | A collection made from `openapi.json`: `node integrations/generic/postman/build.mjs` |
| `hosted/` | Shopify: marks an order as paid, for a manual payment method that leads to your own page |

## Test
`npm test` in `integrations/`. Last run on 2026-12-24: 7 tests passed, one of them in Chromium.

## Licence
Apache-2.0.
