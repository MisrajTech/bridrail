# Choosing a provider

Do not work from memory. Ask the SDK, which contacts nobody for this:

```sh
npx bridrail-fintech list-providers --country SA --payment-method mada
npx bridrail-fintech describe-provider --provider tap
```

With the Bridrail MCP server, `get_provider` also has `knownIssues`.

- **Every connector is Experimental.** 17 are tested against prepared answers in the shape of each provider's documentation. None has been run in a provider's sandbox. Say this when you recommend one.
- **Eleven more are only researched** (Planned), such as Telr, Fawry and PayTR. There is no code for them.
- **Required fields differ.** If the code always sends `customer`, `billing`, `returnUrl` and `webhookUrl`, most providers take the same request. Tabby and Tamara also need `items` and `customer.registeredAt`. iyzico needs an identity number.

## To plan for

| Provider | What happens | What to do |
| --- | --- | --- |
| PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani, Al Rajhi | They never report a refund. The SDK knows those it made itself, while its `store` remembers them | Refund through the SDK, and record it with the order: [refunds.md](refunds.md) |
| ClickPay, Al Rajhi, Geidea | How a webhook proves itself was not confirmed from their own text | See one accepted in the sandbox first |

Bridrail is not affiliated with any provider named here.
