# Bridrail Checkout

`bridrail-fintech-checkout` on npm: one checkout for every provider that Bridrail supports, in Arabic and English. Add it once.
Which providers take the money, and which ways to pay the customer sees, is configuration from then on.

It is optional and separate: Bridrail works without it. It has no dependencies of its own, and the browser
part is about 26 KB compressed. The customer always enters the card on the provider's page or in its fields, so
card numbers never reach your server.

> Not yet run against a provider's real sandbox. It has been tested with practice providers that follow their
> documentation, in a real browser. Do a sandbox payment with your own account before you sell with it.

## Add it to a shop

```sh
npm install bridrail-fintech bridrail-fintech-checkout
```

**1. One route on your server.** You write two functions: one that finds an order, and one that keeps what is known
about its payment.

```ts
// lib/payments.ts
import { Payments } from 'bridrail-fintech';
import { checkoutRoute } from 'bridrail-fintech-checkout/server';

export const payments = new Payments(); // Providers and keys come from the environment.

export const checkout = checkoutRoute(payments, {
  url: 'https://shop.example/api/checkout',            // where this route is mounted, as the outside world sees it
  resultUrl: (id) => `https://shop.example/orders/${id}`, // where the customer lands afterwards
  order: async (id, request) => {
    const order = await db.orders.find(id);
    // `request` is the customer's. If your order numbers can be guessed, check here that the order is theirs.
    return order && { amount: order.total, currency: 'SAR', country: 'SA', customer: order.customer, items: order.items, attempts: order.attempts, status: order.paymentStatus, version: order.version };
  },
  save: async (id, { attempts, status, before, payment, paidAgain }, was) => {
    // Written only if nobody else wrote in between. `false` makes the checkout read again and join both.
    const written = await db.orders.updateWhere({ id, version: was.version }, { attempts, paymentStatus: status, paymentId: payment?.id, version: was.version + 1 });
    if (!written) return false;
    if (status === 'paid' && before !== 'paid') await fulfil(id);      // exactly once
    for (const extra of paidAgain ?? []) await flagForRefund(extra.id);
  },
});
```

```ts
// app/api/checkout/[...path]/route.ts, in Next.js
import { checkout } from '@/lib/payments';
export const GET = checkout;
export const POST = checkout;
```

`checkoutRoute` returns a function from `Request` to `Response`, so it also fits Hono, SvelteKit, Remix, Astro, Bun
and Deno. Behind Express or `node:http`, see [Other servers](#other-servers).

**2. One element on the page where the customer pays.** Use the same page for `resultUrl`: it shows the choice, the
wait or the receipt, whichever is true. If your own page also prints the order's status, it is up to date when the
customer arrives, unless the provider took more than four seconds to answer.

```tsx
'use client';
import { Checkout } from 'bridrail-fintech-checkout/react';
export const Pay = ({ order }) => <Checkout order={order} locale="ar" />;
```

**3. The environment.**

```sh
PAYMENT_PROVIDER=moyasar,tabby      # in order of preference
MOYASAR_SECRET_KEY=sk_test_…
TABBY_SECRET_KEY=sk_test_…  TABBY_MERCHANT_CODE=…  TABBY_REGION=SA
```

Changing `moyasar` to `tap`, or taking `tabby` out, is all it takes to switch. Nothing is compiled or edited.
`npx --no-install bridrail-fintech providers` shows every provider and the variables it needs.

Fulfil the order when `save` says that it *turned* paid, as above, and at no other moment. Give `Payments` a
[`store`](../../docs/stores.md) that lasts as well: seven providers go on calling a refunded payment paid, and with it such an order
becomes `refunded`.

## Try it without an account

`PAYMENT_PROVIDER=mock` gives a customer who always pays; there is no page to look at. For payment pages, declines
and webhooks, start the practice providers with `npx --no-install bridrail-fintech sandbox --shop http://localhost:3000`, or from code:

```js
import { startSimulator, simulatorFetch } from 'bridrail-fintech/testing';
await startSimulator(4700); // in a process of its own

// In the shop. Leave the variable unset in production, and nothing is replaced.
const practice = process.env.PAYMENT_SIMULATOR;
new Payments({ ...(practice ? { fetch: simulatorFetch(practice) } : {}) });
```

`examples/store` in the repository is a whole Next.js shop that does this.

## What it takes care of

- **Which ways to pay exist.** It asks each configured provider's connector what it offers for this amount, currency,
  country and customer, and shows only that. Apple Pay is hidden where the browser has none.
- **The amount** comes from your `order` function. The browser only says which total the customer saw: if it is not the
  order's any more, nothing is started, and they are shown the new one.
- **No second payment.** Before a new try it asks the provider about the earlier ones. A paid, refunded or unknown
  order cannot be paid again.
- **No answer from a provider** ends as `unresolved`: the customer is told not to pay again, and nobody else is
  tried. Look at that order yourself.
- **The customer who never comes back.** Webhooks arrive below the same route, at `…/webhook/<provider>`, and settle
  the order. Tap, PayTabs, ClickPay, MyFatoorah, Paymob and Geidea are told that address with each payment. For Moyasar, HyperPay,
  Checkout.com, noon, Paylink, Tabby, Tamara, Al Rajhi, Thawani, iyzico and Amazon Payment Services you enter it in their dashboard.
- **Pay-later providers** only reserve the money. It is taken at once, or by you with `capture: 'later'`.
- **One order, one charge.** While a payment page is open, pressing *pay* again leads back to it. If a customer reserves
  with two pay-later companies, one is taken and the other released. Only somebody who pays on two old pages in two tabs
  can still pay twice, with any provider: `save` then gets `paidAgain`, once. Refund those.
- **A provider that is away** never makes it look as if nothing was paid. The customer reads that the payment is being
  checked, and a paid order stays paid.
- **At most 20 tries for one order**, and at most ten questions to a provider in ten seconds, whether somebody looks at it, comes
  back from paying or presses *pay*. After that a look repeats the last answer, and *pay* answers `busy`.

`status` is one of `open`, `processing`, `paid`, `failed`, `unresolved` and `refunded`.

**The customer who never comes back.** If no webhook arrives either, somebody has to ask. Run this every few minutes over
orders that are `open`, `processing` or `unresolved` and have attempts:

```ts
await checkout.settle(id);   // asks the provider, saves what it says, and returns it
```

**More than one server.** Nothing else to install or run: your own order is the lock. Each try is written on it before any
provider is asked, so only one server can start it. All it takes is a `save` that refuses a late write:

```ts
save: async (id, { attempts, status }, was) => {
  const { rowCount } = await db.query('UPDATE orders SET attempts = $2, status = $3, version = version + 1 WHERE id = $1 AND version = $4', [id, JSON.stringify(attempts), status, was.version]);
  return rowCount === 1;   // false: somebody else was faster, and the order is read again
}
```

**A server that dies while it starts a payment** leaves its try on the order. For two minutes others say that a payment is
being started. Then the provider is searched: if it has no such payment, the customer can go on; a provider that cannot be
searched (Tap and Moyasar are among them) leaves the order `unresolved` until its webhook arrives or you have looked. Give
serverless functions more time than `timeoutMs`, which is 20 seconds, so that the platform does not cause this.

## Make it yours

Open the studio, change what you like while the real checkout follows, and copy the settings:

```sh
npx --no-install bridrail-fintech-checkout-studio
```

It writes plain JSON. Spread it into `checkoutRoute`, and every page follows:

```ts
import config from './checkout.config.json';
checkoutRoute(payments, { ...config, url, resultUrl, order, save });
```

| Setting | What it does |
| --- | --- |
| `layout` | `rows`, `tiles` or `wallet` |
| `theme.preset` | `plain`, `palm`, `sea`, `rose`, `morph`, `clay` or `night` |
| `theme.accent`, `ground`, `surface`, `ink` | Colours. Text on them is made readable by itself: for hex, `rgb()`, `hsl()` and the common names everywhere, in a browser for every other colour too. One that cannot be read, such as `var(--brand)`, is kept and warned about |
| `theme.currency` | `sign` for a currency's own symbol where there is one, or `code` for letters |
| `theme.radius`, `density`, `motion`, `font`, `notch` | Corners in pixels; `compact`, `regular` or `roomy`; `full`, `calm` or `none`; a font your page loads; the ticket's notches |
| `card` | `page` (the provider's) or `here`: [typed in your page](#the-card-typed-in-your-page) |
| `only` | `payment`: no address and no delivery |
| `methods`, `hide` | Which way to pay comes first, and which is not shown |
| `split` | `{ "tabby": 4 }` tears the amount into its payments. Take the number from your contract |

For the last word, set the CSS variables on the element (`--fr-accent`, `--fr-radius`, …), style its parts
(`fr-checkout::part(button)`), replace any sentence (`messages`), and
[show the networks' marks](#marks).

## Templates

Eight finished checkouts that also ask for the address and the delivery when something is missing. They all use the
same engine and the same route, so changing one for another changes nothing but the look.

```tsx
import { BentoPro, Panel } from 'bridrail-fintech-checkout/react';

<BentoPro order={order} locale="ar" mode="auto" />

<Panel placement="auto" open={open} onClose={() => setOpen(false)}>   {/* a sheet on a phone, at the side on a desktop */}
  <BentoPro order={order} bare />
</Panel>
```

| Component | Element | |
| --- | --- | --- |
| `FusionAir` | `<fr-fusion-air>` | Three light tiles; the one you touch opens |
| `BentoPro` | `<fr-bento-pro>` | A wide address tile above delivery and payment |
| `WalletStack` | `<fr-wallet-stack>` | Coloured cards, stacked |
| `FusionPills` | `<fr-fusion-pills>` | Small capsules that open in place |
| `ControlCenter` | `<fr-control-center>` | Dark controls with round, coloured icons |
| `GlassFusion` | `<fr-glass-fusion>` | Translucent tiles over your background |
| `FusionOne` | `<fr-fusion-one>` | One button that opens into capsules |
| `Adaptive` | `<fr-adaptive>` | One button; capsules when all is known, tiles when something is missing |
| `Template` | `<fr-template>` | Whichever `variant`, or `template` in the shop's settings, names |

Outside React: `import 'bridrail-fintech-checkout/templates'`, or the file `dist/templates.min.js` (about 39 KB compressed,
everything included). See and compare them all, with their properties and code, in the studio under *Templates*. Their
look is inspired by a phone's wallet and controls; they are not made or endorsed by Apple, and the icons are our own.

**The adapters.** Two more functions connect your addresses and deliveries. Leave out what you do not need: a tile
without data is not shown.

```ts
checkoutRoute(payments, {
  // …
  order: async (id, request) => ({
    // …
    // The amount already includes the chosen delivery. Choose one for the customer where you can.
    delivery: { chosen: 'standard', options: [{ id: 'standard', name: 'Standard', note: '2 to 4 days', amount: 2000 }, …] },
    // Saved addresses only for the customer they belong to: look at `request`. `fields` is what to ask for a new one.
    addresses: { chosen: 'home', options: [{ id: 'home', name: 'Home', note: 'Khobar' }], fields: ['firstName', 'phone', 'line1', 'city'] },
    preferred: 'tabby',
  }),
  deliver: (id, option) => db.orders.setDelivery(id, option),   // and the new amount
  address: async (id, to, request) => {                          // `to` is { option } or { details }
    if ('details' in to && !validPhone(to.details.phone)) return { wrong: ['phone'] };
    await db.orders.setAddress(id, to);
  },
});
```

An order without an address or a delivery that you asked for cannot be paid, whatever a browser sends. Once a payment
was started neither can be changed, because that payment is for the old amount.

`action` changes what the button says: `pay`, `order`, `book`, `donate`, `top_up` or `reserve`. The networks of a card
are named, or [shown by their marks](#marks).

**Where it sits.** `Panel`, or `<fr-panel>`, puts any component `inline`, `floating`, in a `sheet`, at the `side`, or
`auto`. It keeps clear of the notch and the on-screen keyboard; for the notch your page needs
`<meta name="viewport" content="width=device-width, viewport-fit=cover">`. Every component follows the width it is given,
from 280 pixels, and not the width of the screen.

## The island

`Island`, or `<fr-island>`, is one liquid pill that opens into the delivery and the ways to pay. A drop of it parts at
the side: it is the way back, it turns while the payment is under way, and it flows back in once the order is paid. It has
no dependency. `templates/island-motion.tsx` is a version made with React and [Motion](https://motion.dev), to copy and change.
The island does not ask for an address.

## Apps

The engine (`bridrail-fintech-checkout/headless`) touches nothing of a browser by itself. What it needs from its
surroundings is a `platform`: how to open the payment page, and how to know that the customer is back.
`templates/react-native.tsx` is a starting point for React Native and Expo. It has been type-checked, and the engine
runs in tests without a browser, but it has not been tried on a phone.

In a web view inside an app the web components work as they are.

## The card, typed in your page

By default the customer types the card on the provider's page. With `card: 'here'`, the provider's own fields stand in the
checkout, in every template, the page and the island:

```ts
checkoutRoute(payments, { card: 'here', url, resultUrl, order, save });
```

```tsx
import { Checkout } from 'bridrail-fintech-checkout/react';
<Checkout order={order} logos />        // `logos`: the marks of mada, Visa, Mastercard and the others, in place of their names
```

| Provider | Add to the environment | What stands in your page | Apple Pay |
| --- | --- | --- | --- |
| Moyasar | `MOYASAR_PUBLISHABLE_KEY` | Its payment form, version 2.3.4, checked by its fingerprint | Its button |
| Checkout.com | `CHECKOUT_PUBLIC_KEY` | Flow, its fields in frames of its own | Its button |
| Tap | `TAP_PUBLIC_KEY` | Card SDK v2, in a frame of its own | on its page |
| HyperPay | nothing | COPYandPAY | on its page |
| the others | | their own page, as before | their page |

Nothing changes in your code when the provider changes. A provider without fields, without the key, or whose script cannot be
loaded, takes the card on its page. These are public keys, made to be seen; the checkout refuses to start with a secret one in
their place.

**What the customer sees.** The picture of the card follows the typing: the marks narrow down with the first digits, a mada card
that is also a Visa shows both, the card turns over for the security code, and a mistake is pointed out once the customer has
left the field and not before. The button names what is still missing. While it is paid, everything stays in its place.

**Where the card goes.** The fields belong to the payment company, and what is typed goes from them to its servers over TLS. This
library hears names and states, and gets a token that is good for one payment, or nothing at all. **There is no field for a card
number in it, none in your server's route, and a token that is used twice is refused.** Three things to know:

- Tap's and Checkout.com's fields are in frames that your page cannot read. **Moyasar's form is drawn in the page itself** by
  Moyasar's script, so any other script of your page could read it. Keep other people's scripts off that page. Your PCI DSS
  questionnaire can be a longer one than with a page of the provider: ask your provider which one applies.
- We add no encryption of our own. It would protect nothing that TLS and the provider's fields do not.
- Apple Pay needs your domain to be registered with the provider, and an Apple device. It has never been tried with a real one.

**Only the payment.** `only: 'payment'` leaves out the address and the delivery, for a donation, a bill, a top-up or a shop that
has asked for them already:

```ts
checkoutRoute(payments, { card: 'here', only: 'payment', action: 'top_up', url, resultUrl, order, save });
```

**How a payment can end**, in the customer's words, in Arabic and English, from the code the bank gave:

| | The customer reads | and can |
| --- | --- | --- |
| paid | Paid. Thank you. | |
| 3-D Secure | Opening your bank's page | approve, refuse, or come back without an answer |
| `insufficient_funds`, `expired_card`, `wrong_details`, `limit`, `not_allowed`, `authentication` | what it was, and what helps | type another card, or pay another way |
| `declined` | that the bank refused. A card that was reported lost or stolen is not told apart, so that a thief learns nothing | the same |
| processing | that it is being checked, and that nobody has to pay again | close the page |
| unknown | that we do not know yet, and not to pay again | wait for the shop |

### Marks

`import 'bridrail-fintech-checkout/logos'`, or `logos` in React (14 KB, on its own), shows mada, Visa, Mastercard, American Express, UnionPay, JCB,
Discover, Diners Club, Maestro and STC Pay. The files are Moyasar's (MIT) and Aaron Fagan's (Apache-2.0); **the marks belong
to their networks**, whose rules you accept by showing them, and who have not looked at this. mada is always first and never
smaller than the others, without a white box around it, and with white letters on a dark ground. Give your own files for newer ones, and
for those that nobody has published under a licence, such as KNET, BENEFIT, NAPS, OmanNet, Meeza and Jaywan:

```ts
import { useLogos } from 'bridrail-fintech-checkout/logos';
useLogos({ knet: '/marks/knet.svg', mada: '/marks/mada.svg' });
```

Without a build step it is a script of its own: `dist/logos.min.js`, beside `dist/templates.min.js`.

Apple's marks are not among them: Apple hands them out itself, and its button is drawn by the provider's script. A slot such
as `<img slot="mark-mada" src="/marks/mada.svg" alt="">` still wins over everything, for one element. Without any of it the
networks are named in words.

### Your own page

Connect a provider's fields to a page of your own with one line. The states are then in `card.state`:

```ts
import { createCard, tapHandlers } from 'bridrail-fintech-checkout/cards';

const card = createCard();
card.subscribe(({ networks, possible, cvv, fields, ready }) => { … });   // ['mada', 'visa'], [], 3, { number: { state, wrong } }, true
renderTapCard('card-sdk', { ...settings, ...tapHandlers(card) });
```

`ready` is the provider's word, never ours. Give `createCard` a `focus` function if your provider lets you move the cursor,
and it goes on to the next field when one is finished: once, and never when the number could be longer.

`bridrail-fintech-checkout/cards` (4 KB, separate from everything else) also has the reading itself, for the first six or
eight digits that providers hand out, and for pages that are certified to hold card data: `detectCard`, `checkNumber`,
`checkExpiry`, `checkCvv`, `formatNumber`.

| | |
| --- | --- |
| mada | The 157 BINs on the [list that Checkout.com publishes](https://www.checkout.com/docs/files/Mada_BINs.csv), as of 2 December 2026, of six and of eight digits, alone or together with Visa or Mastercard |
| Visa, Mastercard, American Express, UnionPay, JCB, Discover, Diners Club, Maestro, Troy | The ranges and lengths of Braintree's `credit-card-type` 10.3.1 |
| Meeza | Four BINs from a public directory, not confirmed by the network |
| KNET, BENEFIT, NAPS, OmanNet, Jaywan | No official list is public. They are shown when a provider names them, and never guessed |

**Keep the mada list fresh.** Banks get new BINs. `cardData.mada` is the day of the list. Take a newer one without waiting
for us: `checkNumber(digits, withRanges({ mada: csvText }))`; in this repository, `npm run cards -- --mada <file> --updated <date>`.

**It helps the customer and decides nothing.** An unknown card is never called wrong, a network you did not name is only
mentioned, and no payment is routed or refused by any of this. The provider checks the card, picks the network and takes
the money.

## The currency sign

Amounts carry the currency's own sign where it is known: the Saudi riyal, the UAE dirham, the Omani rial and the Turkish lira. They
are drawn as SVG, because Unicode has the new ones (`U+20C1`, `U+20C3`, `U+20C4`) but most phones and computers have no font with
them yet. The decimals are those that the payment is counted in: three for KWD, BHD, OMR, JOD, IQD, TND and LYD. The
[Saudi Central Bank's rules](https://www.sama.gov.sa/ar-sa/Currency/SRS/Documents/Guidelines.pdf) are kept: left of the
number in Arabic and English, a space between, as tall as the digits, never stretched, in the colour of the text. Screen
readers hear "249.00 Saudi riyals".

Use the same sign for the prices on your other pages:

```tsx
<Price amount={24900} currency="SAR" locale="ar" />          // from bridrail-fintech-checkout/react, also on the server
```
```html
<fr-price amount="24900" currency="SAR"></fr-price>          <!-- anywhere else -->
```

`signSvg('SAR')` gives the bare SVG for templates and e-mails. Other currencies keep their letters, until you ask for the written marks
that come in an entry of their own, or give your own outlines. `theme.currency: 'code'` uses letters for all.

```ts
import { addSigns } from 'bridrail-fintech-checkout/signs';
import { marks } from 'bridrail-fintech-checkout/marks';   // KWD, BHD, QAR, JOD, IQD, EGP and others
addSigns(marks);
```

## Use only the parts you need

Parts with the same `order` share one checkout, wherever they stand on the page.

| Element | React | What it is |
| --- | --- | --- |
| `<fr-checkout>` | `Checkout` | Everything below, in order |
| `<fr-amount>` | `Amount` | The amount as a ticket. Alone, on a product page: `<fr-amount amount="24900" currency="SAR" parts="4" provider="tabby">` |
| `<fr-lines>` | `Lines` | What is being paid for |
| `<fr-methods>` | `Methods` | The ways to pay |
| `<fr-pay>` | `Pay` | The button, which becomes the progress |
| `<fr-status>` | `Status` | What happened, also announced to screen readers |
| `<fr-island>` | `Island` | The whole checkout in one pill |
| `<fr-panel>` | `Panel` | A place for any of these: sheet, side, floating |
| `<fr-price>` | `Price` | Any amount, with the currency's sign |

`<fr-checkout>` sends a `phase` event with `detail.phase` whenever it moves on, and a `card` event with what a card form in the
page reports (`onPhase` and `onCard` in React).

| Where | How |
| --- | --- |
| React, Next.js | `import { Checkout } from 'bridrail-fintech-checkout/react'` |
| Vue, Nuxt | `import 'bridrail-fintech-checkout'`, then `<fr-checkout :order="id" @phase="…">`, with `isCustomElement: (tag) => tag.startsWith('fr-')` |
| Angular | the same import, `schemas: [CUSTOM_ELEMENTS_SCHEMA]`, then `<fr-checkout [attr.order]="id" (phase)="…">` |
| Svelte | the same import, then `<fr-checkout order={id} onphase={…}>` |
| Plain HTML | see below |

Without any build step: serve `node_modules/bridrail-fintech-checkout/dist/checkout.min.js` from your site, then

```html
<script type="module" src="/checkout.min.js"></script>
<fr-checkout order="4471" locale="ar"></fr-checkout>
```

| Attribute | |
| --- | --- |
| `order` | Your order number |
| `endpoint` | Where `checkoutRoute` is mounted. `/api/checkout` when left out |
| `locale` | `ar` or `en`. The page's `lang` when left out |
| `layout` | `rows`, `tiles` or `wallet`, instead of the one in your settings |

The element also has the properties `theme`, `messages` and `checkout` (a store from `createCheckout`).

## Or draw everything yourself

The headless checkout has all of the behaviour and none of the looks.

```tsx
import { useCheckout } from 'bridrail-fintech-checkout/react';

const { state, select, pay } = useCheckout({ order: '4471', locale: 'ar' });
// state.phase    loading, ready, updating, securing, starting, leaving, checking, processing, paid, failed, unresolved, refunded, unavailable
// state.methods  [{ id: 'card', includes: ['mada', 'visa'] }, { id: 'tabby', includes: [], split: 4 }]
// state.problem  why, when there is something to say
```

`updating` is a delivery or an address being saved, `securing` a card being encrypted. Another `order` gives another checkout.

Outside React, `createCheckout` from `bridrail-fintech-checkout/headless` is a store with `subscribe`, `load`,
`select`, `pay` and `check`. In Svelte it is a store as it is. If a card is typed here, `method.fields`
says which form to show, and `state.widget` which script to load once a payment was made. The ready-made elements do both;
with your own, give `client.useCard` something to ask for the token. `cardForm` in the options replaces how a form is shown:
it returns `{ token, focus, remove, quiet }`, each of them optional.

## What the route answers

You need this only to write your own client, or to test without a browser. Everything is JSON.

| Request | Answer |
| --- | --- |
| `GET …/session?order=4471` | `{ order, status, methods, theme, layout, only, testMode }`. A method that is typed here has `fields` |
| `POST …/pay` with `{ "order": "4471", "method": "card", "locale": "ar" }`, and `token` with `form` where the card was typed here | `{ status, next, resultUrl }`, and `declined` with the reason. `next` is where to send the customer: `{ type: "redirect", url }`, `{ type: "form", url, fields }` or `{ type: "widget", … }`. Needs `content-type: application/json`; an `Origin` header has to be your own |
| `GET …/status?order=4471` | `{ status }`, asked from the provider now, or the last answer after ten questions in ten seconds |
| `GET` or `POST …/return?order=4471` | Settles the order, then `303` to `resultUrl`. This is where providers send the customer |
| `POST …/webhook/<provider>` | For the providers |

Failures are `{ "error": … }`: `not_found`, `method_unavailable`, `declined`, `card`, `busy`, `provider_unavailable`, `unavailable` or
`forbidden`. The reason is in your server's log, not in the answer.

## Other servers

```js
// Express 5, or node:http with `req.url` for `req.originalUrl` and `req.path`. Mount it before express.json(): webhook signatures need the untouched body.
import { Readable } from 'node:stream';
app.use(async (req, res, next) => {
  if (!req.path.startsWith('/api/checkout/')) return next();
  const body = req.method === 'POST' ? { body: Readable.toWeb(req), duplex: 'half' } : {};
  const answer = await checkout(new Request(new URL(req.originalUrl, 'https://shop.example'), { method: req.method, headers: req.headers, ...body }));
  res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(Buffer.from(await answer.arrayBuffer()));
});
```

## Accessibility

Native radio buttons and a native button, so the keyboard and screen readers work as they do everywhere else.
Results are announced, and after a payment by keyboard the focus is on what happened. Every element
says which language it speaks. With reduced motion, every change goes straight to its end. An automated check (axe-core)
finds no faults in any state; nobody has yet tested it with a screen reader.

## Content-Security-Policy

`script-src 'self'; style-src 'self'; connect-src 'self'` is enough; nothing needs `unsafe-inline`. If you also set
`form-action`, allow your provider's host, because some are reached with a form. 

With `card: 'here'`, also allow the provider you use. The addresses of the scripts are written in this package, never sent by a server:

| | `script-src` | also |
| --- | --- | --- |
| Moyasar | `https://cdn.jsdelivr.net` | `style-src https://cdn.jsdelivr.net 'unsafe-inline'`, `connect-src https://api.moyasar.com`, `img-src data:`, `font-src data:` |
| Checkout.com | `https://*.checkout.com` | `connect-src`, `frame-src` and `img-src https://*.checkout.com` |
| Tap | `https://tap-sdks.b-cdn.net` | `frame-src https://sdk.tap.company` |
| HyperPay | the host in its documentation, for your environment | the same, for frames, styles and connections |

Moyasar's line was tried with its real form. The others are from the companies' documentation; try them in your sandbox.
