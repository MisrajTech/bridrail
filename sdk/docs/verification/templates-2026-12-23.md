# The checkout templates, 23 December 2026

The eight templates were supplied by the project's owner as one React and Motion component with a stylesheet
(`templates-checkout-sdk.zip`, with `CODEX_TASK.md`). This is what became of them, and what was checked.

## What is where

| File in `packages/checkout` | What it holds |
| --- | --- |
| `src/catalog.ts` | The list of the eight, in the category `checkout`. Studio, lab and tests read it |
| `src/templates.ts` | The one component behind them, an element for each, the movement |
| `src/templates-styles.ts`, `src/words.ts`, `src/icons.ts` | Their looks, words in English and Arabic, eight icons and the arrow |
| `src/theme.ts` (`morphTokens`) | The supplied design tokens; the spring is 320 and 28 |
| `src/panel.ts` | Sheet, side, floating, inline |
| `src/island.ts`, `src/liquid.ts` | The island and its liquid outline |
| `src/browser.ts` | What the engine needs from a browser. An app brings its own |
| `src/lab.ts` | The lab and its pretended shop. Nothing else imports it |
| `src/headless.ts`, `src/server.ts` | The engine and the route, with addresses, deliveries and the seen total added |
| `studio/templates.html` | The catalog: previews, properties, code. Every state has a link, such as `#variant=bento-pro&mode=dark&customer=new` |
| `templates/` | To copy: the island with React and Motion, a start for React Native |
| `test/templates.mjs`, `test/engine.mjs`, `test/speed.mjs` | The checks below |

## What was changed, and why

- **Web components instead of React with Motion**, so that they also work in Vue, Angular, Svelte and plain HTML, without
  a dependency. The React components have the same names.
- **The total comes from the server.** The original added the delivery to the amount in the browser.
- **“Please retry” is gone** where it is not known whether money moved. Such an order cannot be paid again until a person has looked.
- **Words of 11 and 12 pixels became 13 and more**, orange and grey words were darkened, and pastel cards keep dark words in
  dark mode: the original did not reach the contrast of WCAG AA there.
- **The demo card “4242”** has no counterpart. The library can charge a kept card only without the customer present, which is
  not what a checkout is.

## What was checked

| | Chrome 159 | WebKitGTK 2.52 |
| --- | --- | --- |
| 384 stories at 320 px: each template, light and dark, English and Arabic, returning and new, each tile open, wrong address, paid, declined, unknown, offline, on its way. With axe | pass | pass |
| 440 more: ten widths from 280 to 1280 px, six currencies with seven figures | pass | pass |
| Touch targets of 44 px, nothing cut off or scrolling sideways, a strict Content-Security-Policy | pass | pass |
| Sheet and side panel in both directions: open, focus, Escape, close, pull down, above a keyboard | pass | pass |

One compiled Next.js shop paid with seven provider setups, by a stranger and by a returning customer, against practice
providers. On a processor slowed down six times a press is answered in 30 to 60 ms, depending on how busy the machine was, and frames take 17 ms (Glass Fusion: up to 33).

## What was not

- **No iPhone, iPad or Android phone.** WebKitGTK shares its engine with Safari, not its keyboard, notch or gestures. The
  keyboard was imitated. Firefox was not available here.
- **No screen reader** was listened to. The names, roles and announcements were checked by tools only.
- **No provider's sandbox.** See [verification](../verification.md).
- The project has no linter; its strict type check is what stands in for one.
