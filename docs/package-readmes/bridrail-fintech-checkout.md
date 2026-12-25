<!--
PROPOSAL for the npm page of bridrail-fintech-checkout. The SDK is not changed: its own README stays as it is until
the owner decides. The package is on npm since 0.2.0 with the README of the checkout, and the same conditions hold as
for bridrail-fintech.md. The sample runs against the packed 0.2.1.
-->

# bridrail-fintech-checkout

**A checkout for [`bridrail-fintech`](https://www.npmjs.com/package/bridrail-fintech) in Arabic and English: one server route, and components that show the ways to pay which your providers offer.** Web components, React, or only the behaviour without any looks. Part of the open source project [Bridrail](https://rails.brdgpay.com/en), by BrdgPay.

> **Experimental.** A real browser bought through it in tests, against practice providers that the project wrote itself. No provider's own sandbox, no real phone and no screen reader has been used yet. Make a sandbox payment with your own account before you sell with it.

```sh
npm install bridrail-fintech bridrail-fintech-checkout
```

Node.js 20.19 or later on the server. No runtime dependencies. React 18 or later only if you use the React components.

## 1. The server route

You write two functions: one that finds an order, and one that saves it.

```js file=route.mjs run
import { Payments } from 'bridrail-fintech';
import { checkoutRoute } from 'bridrail-fintech-checkout/server';

const orders = new Map([['4471', { amount: 24900, currency: 'SAR', status: 'open', attempts: [], version: 1 }]]); // your database

export const checkout = checkoutRoute(new Payments({ provider: 'mock' }), {
  url: 'https://shop.example/api/checkout',
  resultUrl: (id) => `https://shop.example/orders/${id}`,
  order: (id) => orders.get(id), // the amount always comes from here, never from the browser
  save(id, { attempts, status, before }, was) {
    const order = orders.get(id);
    if (order.version !== was.version) return false; // somebody else wrote first
    orders.set(id, { ...order, attempts, status, version: order.version + 1 });
    if (status === 'paid' && before !== 'paid') console.log('fulfil order', id);
  },
});

const session = await (await checkout(new Request('https://shop.example/api/checkout/session?order=4471'))).json();
console.log(session.status, session.methods.map(({ id }) => id).join(', '));
```

```text
open card
```

`checkout` is a function from `Request` to `Response`. Mount it for GET and POST on a path that catches everything below `url`. With `bridrail-fintech` you choose the provider in the environment.

## 2. The component

```tsx
import { Checkout } from 'bridrail-fintech-checkout/react';

<Checkout order="4471" locale="ar" />
```

Without React:

```html
<script type="module">import 'bridrail-fintech-checkout';</script>
<fr-checkout order="4471" locale="ar"></fr-checkout>
```

The second form needs a bundler, or an import map, to find the package. The component shows the choice, the wait or the receipt, so use the same page for `resultUrl`.

## Where the card is typed

On the provider's page, unless you choose otherwise. With `card: 'here'`, the provider's own fields appear in your page. That works with Moyasar, Checkout.com, Tap and HyperPay. This package has no field for a card number. The forms of Moyasar and HyperPay run in your page itself, so keep other people's scripts off it.

## Know before you use it

- Write theme colours as `#rrggbb`. With names or `rgb()`, the text on the button can become unreadable.
- `useCheckout` keeps the first order it was given. Put `key={order}` on the component that uses it.
- Some providers do not report refunds, and their orders stay `paid`. Record refunds yourself.

## Imports

| Import | For |
| --- | --- |
| `bridrail-fintech-checkout` | The web components |
| `bridrail-fintech-checkout/react` | The React components and `useCheckout` |
| `bridrail-fintech-checkout/headless` | The behaviour, for a design of your own |
| `bridrail-fintech-checkout/templates` | Eight finished checkouts that also ask for an address and a delivery |
| `bridrail-fintech-checkout/server` | The route |

[Documentation](https://rails.brdgpay.com/en/docs/checkout), in English and [Arabic](https://rails.brdgpay.com/ar/docs/checkout).

Apache-2.0. Not affiliated with any payment provider or card network. Using this package does not make you compliant with PCI DSS.
