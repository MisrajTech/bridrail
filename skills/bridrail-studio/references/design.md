# bridrail.design.json

Plain JSON, safe to commit. A field that is missing has its usual value, so a short file is enough:

```json design
{
  "version": 1,
  "name": "my-shop",
  "stack": { "front": "next", "server": "next", "typescript": true },
  "market": { "country": "SA", "currency": "SAR", "languages": ["ar", "en"], "first": "ar" },
  "providers": ["moyasar", "tabby"],
  "template": "fusion-air",
  "methods": { "order": ["apple_pay", "card"], "split": { "tabby": 4 } },
  "theme": { "preset": "palm", "accent": "#14573a", "radius": 20 },
  "data": { "views": [{ "id": "today", "kind": "table", "title": { "en": "Today’s orders", "ar": "طلبات اليوم" }, "columns": ["reference", "status", "amount"], "filter": "all", "period": "today" }] }
}
```

| Field | Values |
| --- | --- |
| `stack.front` | `next`, `react`, `vue`, `nuxt`, `svelte`, `angular`, `html` |
| `stack.server` | With the SDK in it: `next`, `express`, `fastify`, `nest`, `hono`, `node`. Beside the gateway of the SDK: `laravel`, `django`, `fastapi`, `go`, `rails`, `spring` |
| `market` | A country of two letters, a currency of three, the languages `ar` and `en`, and which one is `first` |
| `providers` | Names from `npx bridrail-fintech providers`. The first is asked first |
| `failover` | `true`: another provider is asked when the first one surely took nothing |
| `mode` | `template`: a finished checkout. `blocks`: the arrangement in `layout` |
| `template` | `fusion-air`, `bento-pro`, `wallet-stack`, `fusion-pills`, `control-center`, `glass-fusion`, `fusion-one`, `adaptive` |
| `look` | `light`, `dark`, `auto` |
| `placement` | `page`, `sheet`, `side`, `floating` |
| `layout` | `columns` 1 or 2, `width`, `gap`, `padding` in pixels, and `blocks` |
| `methods` | `layout` is `rows`, `tiles` or `wallet`. `order`, `hidden`, `split`, `logos`. `card` is `page` (on the provider's page) or `here` |
| `theme` | `preset` is `plain`, `palm`, `sea`, `rose`, `morph`, `clay` or `night`. Colours `accent`, `ground`, `surface`, `ink` as `#rrggbb`. `radius`, `density`, `motion`, `font`, `currency` (`sign` or `code`), `notch` |
| `action` | What the button says: `pay`, `order`, `book`, `donate`, `top_up`, `reserve` |
| `asks` | `address` and `delivery`. Only with a server that has the SDK in it |
| `capture` | `now`, or `later` to reserve first |
| `messages` | Words of your own for each language |
| `data.views` | `kind` is `table`, `cards`, `chart` or `timeline`. `filter`: `all`, `open`, `paid`, `failed`, `unresolved`, `refunded`. `period`: `today`, `week`, `month` |

A block has an `id`, a `type` and, with two columns, a `column`: 0 is where reading starts. Types: `heading`, `text`, `image`, `amount`, `lines`, `methods`, `pay`, `status`, `trust`, `divider`, `spacer`, `button`, `html`. Every page needs `pay` and `status`, and `methods` where there is more than one way to pay. Show the `amount` as well.

Columns for orders: `reference`, `status`, `amount`, `currency`, `method`, `provider`, `createdAt`, `paidAt`, `refunded`, `attempts`. There is none for a card or a customer, on purpose.
