# Symptoms

| What is seen | Likely cause | What to do |
| --- | --- | --- |
| Amount wrong by 10, 100 or 1000 | Decimals were assumed. KWD, BHD, OMR, JOD and IQD have three | Use `toDecimal(amount, currency)` and `fromDecimal` for display and input |
| Refunded order counts as paid | The refund was made on the provider's own site, or the store was lost. PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani and Al Rajhi never report one | Decide from refunds recorded with the order |
| `no_route` although a later rule would fit | A rule that matches does not fall through | Put the narrow rule first, or name more providers in it |
| A setting has no effect | It is misspelt. The SDK ignores what it does not know | `validate_config` of the Bridrail MCP server |
| `invalid_webhook` for every event | The body was parsed before the check | Mount the route first, pass raw bytes |
| A payment was made twice with one key | Keys are forgotten after 24 hours, at every restart with the default store, and after 50,000 finished ones | Look at the payment the order has before you create another. A shared `store` helps for a day |
| An order is paid and nothing was shipped | Shipping stood in the handler or in `save` and failed once. The next delivery finds a paid order and does nothing | Write "to ship" with "paid", and let a worker ship. Find old ones: paid, and no parcel |
| A shipped or canceled order is paid again, or shipped twice | The write has no condition on the state | `WHERE status IN ('open', 'unresolved')` |
| A customer paid another amount and the order is still open | The difference was ignored | `unresolved`, and a person is told |
| More was refunded than was taken | Refunds were measured against the order after a partial capture, or a list was written back while another refund ran | `capturedAmount`, a lock, and one row for each refund |
| In tests a provider is suddenly not asked any more | Five failures in a row opened the circuit breaker | A new `Payments` for each test |
| Simulation of Al Rajhi shows an encrypted body | That is what is sent | Read the text before encryption, which stands beside it |
| `npx bridrail-fintech` downloads something, or runs another version | The folder does not have the package, so `npx` takes the newest one from npm | Run it in the project, after `npm install bridrail-fintech` |
| HyperPay: old payment cannot be read | Its checkout can be asked about for a limited time | Store `transactionId` when it succeeds, and use that |
| Checkout.com: webhook names another id | It names the payment (`pay_…`), `create` returned the page (`hpp_…`) | Match by `reference` |

These were read from the source and tests of 0.2.1. If the version differs, check before you rely on a line.
