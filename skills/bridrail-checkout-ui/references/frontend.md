# The page

| Where | How |
| --- | --- |
| React, Next.js | `import { Checkout } from 'bridrail-fintech-checkout/react'`, in a client component: `<Checkout key={order} order={order} locale="ar" />` |
| Vue, Nuxt | `import 'bridrail-fintech-checkout'`, `<fr-checkout :order="id">`, with `isCustomElement: (tag) => tag.startsWith('fr-')` |
| Angular | The same import, `schemas: [CUSTOM_ELEMENTS_SCHEMA]`, `<fr-checkout [attr.order]="id">` |
| Svelte | The same import, `<fr-checkout order={id}>` |
| Plain HTML | Serve `node_modules/bridrail-fintech-checkout/dist/checkout.min.js` from your site, `<script type="module" src="/checkout.min.js"></script><fr-checkout order="4471" locale="ar"></fr-checkout>` |

- **`key={order}` in React.** Without it the component keeps its first order when the number changes.
- `endpoint` says where the route is, if not `/api/checkout`. `locale` is `ar` or `en`; without it the page's `lang` counts.
- In an English page, wrap an Arabic checkout in an element with `lang="ar"`. The component sets `dir` but not `lang`, so a screen reader would use the wrong voice.

## Its look

Plain JSON in the options of `checkoutRoute`: `layout` (`rows`, `tiles`, `wallet`), `theme` (`preset`, `accent`, `ground`, `surface`, `ink`, `radius`, `density`, `motion`, `font`, `currency`), `methods`, `hide`, `only: 'payment'`.

**Give colours as `#rgb` or `#rrggbb`.** With a name or `rgb(…)` the text on the button is always white, which cannot be read on yellow.

**Set `theme.ground` to the background of the page** it stands on. The checkout draws its own ground, so on a page of another colour it looks like a box, and contrast is computed against the wrong one.

With both packages installed, a live preview that writes these settings:

```sh
npx --no-install bridrail-fintech-checkout-studio
```

Eight templates that also ask for address and delivery are in `bridrail-fintech-checkout/templates`, and in React under names such as `BentoPro` and `WalletStack`.

## The card in your own page

The default `card: 'page'` sends the customer to the provider's page. `card: 'here'` puts the provider's own fields into yours, for Moyasar, Checkout.com, Tap and HyperPay. Before you turn it on, tell the person:

- Moyasar's and HyperPay's forms run in the page itself, so any other script there could read the card. Keep other scripts off that page. Tap's and Checkout.com's fields are in frames that the page cannot read.
- It needs a public key (`MOYASAR_PUBLISHABLE_KEY`, `CHECKOUT_PUBLIC_KEY`, `TAP_PUBLIC_KEY`) and more hosts in the Content-Security-Policy. The README of the package lists them.
- It can change which PCI DSS questionnaire applies. That is for the acquirer or an assessor to say.

Never add a field for a card number yourself.
