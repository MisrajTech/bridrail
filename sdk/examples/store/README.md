# A whole shop

A small Saudi shop for coffee things, in Next.js: catalogue, cart, address, payment, receipt, webhook and refunds, in
Arabic and English. It is an example and sells nothing.

Payment code in it: [`lib/payments.ts`](lib/payments.ts), 47 lines, and [one route](app/api/checkout/[...path]/route.ts) of
4. Neither names a provider.

## Run it, without an account

```sh
(cd ../.. && npm ci && npm run checkout)     # builds the two packages, once
npm install
cp .env.example .env
npm run simulator                            # practice providers, in one terminal
npm run dev                                  # the shop, in another: http://localhost:3000
```

Buy something. The yellow page stands in for the provider's: choose what the bank says. To see `/staff`, where orders are
refunded, set `STAFF_PASSWORD` in `.env`.

*Quick checkout* in the cart skips the form: the `adaptive` template asks for whatever is missing, and remembers the
address for the next order. `"template"` in `checkout.config.json` chooses another of the eight.

## Change the provider

Edit `.env` and start both again. No file of the shop changes.

```sh
PAYMENT_PROVIDER=clickpay
CLICKPAY_SERVER_KEY=practice
CLICKPAY_PROFILE_ID=1
```

`node browser-test.mjs` does this seven times with a real browser.

## Use a real sandbox

Remove `PAYMENT_SIMULATOR` from `.env`, put in your own test keys, and give `PUBLIC_URL` an address that the provider can
reach, such as a tunnel.

## Before you copy it

- **Orders are in one JSON file.** Put them in your database. Keep `attempts` and `status` with the order.
- **Attempts are in files on this machine** (`FileState`). With more than one server, use a
  [shared store](../../docs/operations.md).
- **The order number is the key to the order.** It is random and long. If you use short ones, check in `order()` that the
  customer may see it.
- **Staff log in with one password.** Use your own accounts, and serve it over HTTPS.
