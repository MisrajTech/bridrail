# Security

## Reporting a vulnerability

Use **Report a vulnerability** under this repository's Security tab. Without a GitHub account, write to
hello@misraj.ai. Please do not open a public issue. Leave out real keys, card data and customer data.

Anything that can lose money, forge a payment or leak credentials gets a fix or a plan. We name no times.

Only the latest minor version receives fixes before 1.0.

## What the library does

- Refuses requests that contain a card number, CVV or track data: in fields named like one, and card numbers in every other text
  as well. In references, ids and keys only a value that is nothing but a card number is refused; addresses of pages are not searched.
- Verifies webhooks in constant time, refuses to run without a secret, and reads from the provider whatever a signature leaves out.
- Keeps credentials out of errors, traces, `JSON.stringify` and `console.log`. `payment.raw` is not enumerable.
- Sends credentials only to hosts fixed in the connector, and never follows a redirect.
- Refuses test keys in production and live keys in the sandbox, where the key shows which it is. PayTabs, ClickPay, HyperPay,
  MyFatoorah, Paymob, Thawani, noon, Geidea, Paylink, Tamara, Al Rajhi and Amazon Payment Services keys do not show it, and
  iyzico's only show the sandbox: a live one is taken there.
- Never lets the refunds of one payment come to more than was paid, whoever asks and under whichever id.
- Shows a grant with a scope nothing about payments and refunds outside of it.
- Gives agents only what a policy grants, with limits, signed approvals and an audit log. See [`docs/agents.md`](docs/agents.md).
- Counts requests to the gateway for each caller, and for each address without a valid key.
- Has no runtime dependencies.

What it is up against, and what answers it: [`docs/threat-model.md`](docs/threat-model.md).

## What stays with you

- Keep credentials on the server, in a secret manager.
- Take amounts from your own order, never from the browser.
- Check `isPaid` before you fulfil.
- The checkout needs nothing shared but your own orders, with a `save` that refuses a late write. If you start payments
  or refunds yourself, use a [store](docs/stores.md) that lasts, and one that all processes share.
- Limit requests in front of your shop. The checkout only limits what one order can cause.
- Keep an agent off the machine that holds credentials, policy or an approver's key. A shell there gets around all of it.
- Make fulfilment safe to repeat: a webhook can be handled again after a day.
- Watch your provider's dashboard. `reconcile_payments` only compares payments you already know of.
- PCI DSS and local licensing. This project makes no compliance claim.
