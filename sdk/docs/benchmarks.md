<!-- Written by `npm run budgets -- --write`. -->
# Cost and budgets

Measured on 2026-12-25 with Node.js v22.23.5 on 14 × Apple M3 Max. CI fails when a number passes its budget.

| | Measured | Budget |
| --- | --- | --- |
| Runtime dependencies | 0  | 0  |
| Core, gzipped, not minified | 27.1 KB | 28 KB |
| Core plus one connector (Moyasar), gzipped | 29.9 KB | 31 KB |
| Largest connector, gzipped | 3.8 KB | 5 KB |
| Package download | 225.7 KB | 250 KB |
| Package unpacked | 886.8 KB | 1000 KB |
| Core source lines | 1103  | 1300  |
| Engine and MCP server, gzipped | 20 KB | 28 KB |
| Engine and MCP server, source lines | 1008  | 1300  |
| Longest connector, source lines | 173  | 220  |
| Import time, cold process | 13.6 ms | 150 ms |
| Added to a payment, one provider, median | 5 µs | 250 µs |
| Added to a payment, three providers routed by cost, median | 6.1 µs | 400 µs |
| Added to a payment with an idempotency key, median | 8.2 µs | 400 µs |
| Added to a payment through the engine, grant and limits, state in memory | 23.8 µs | 800 µs |
| The same with state and audit log on disk | 26037.9 µs | 60000 µs |
| Optional checkout in the browser, gzipped | 26 KB | 27 KB |
| The same with the island | 30.6 KB | 32 KB |
| The same with all eight templates | 38.7 KB | 40 KB |

"Added to a payment" is the time the library spends itself: a payment through a `fetch` that answers at once,
less the same request sent and parsed by hand. A real provider call takes hundreds of milliseconds on top.
99th percentiles were 46.2 µs, 16.6 µs and 18.4 µs. The 17 connectors average 119 source lines.
