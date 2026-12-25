# Content

`docs/<lang>/<slug>.mdx` and `guides/<lang>/<slug>.mdx`, for every slug in `data/nav.json`, in `en` and `ar`.

```
---
title: Not charging twice
description: One sentence, under 155 characters, that answers the page's question by itself.
status: Available
sources: [docs/safety.md, src/http.ts]   # paths inside sdk
updated: 2026-12-23
---
```

- The first paragraph answers the page's question on its own. No `#` heading in the body: the title is the page's h1. Start at `##`.
- Plain Markdown, GitHub tables, fenced code with a language, and three components: `<Note>`, `<Warning>`, `<Status value="Experimental" />`. No imports.
- Link to other pages as `/docs/<slug>` and `/guides/<slug>`. The site adds the language.
- A JavaScript or TypeScript sample that is complete has a name after the language: ```` ```js file=first-payment.mjs run ````. `packages/content/test/samples.mjs` writes and runs it against the packages in `vendor/`. Use the `mock` provider so that it runs offline. If the next block after it is ```` ```text ````, that is its output, and the test compares the two. A fragment has no `run`, and the test compiles nothing it does not claim to.
- The Arabic page has the same samples, byte for byte, and the same headings in meaning.
- In Arabic text put Latin names inside `<bdi>`: `<bdi>SDK</bdi>`.
