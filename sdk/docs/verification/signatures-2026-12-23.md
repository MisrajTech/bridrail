# Signatures, checked against other libraries

On 2026-12-23, in a throwaway directory with invented keys and no network. The dependencies were read first: 73
packages, none with an install script, no code built from text, and only the providers' own hosts. `npm audit`
found four moderate advisories in the tree below `iyzipay` (`postman-request`), which this library does not use.

| What was checked | By | Result |
| --- | --- | --- |
| iyzico: our request signature, byte for byte | `iyzipay`, iyzico's own SDK | the same |
| iyzico: the answer signature we insist on | `iyzipay`, iyzico's own SDK | the same |
| Tap, PayTabs, HyperPay, Amazon Payment Services, Moyasar, Tabby, Tamara: genuine webhooks accepted, changed ones refused | `@rawasi/payments` | agrees on every one |
| Amazon Payment Services: our payment form's signature | `@rawasi/payments` | the same |
| MyFatoorah, Paymob: genuine webhooks accepted, changed ones refused | `@paykernel` | agrees on every one |

## What this is worth

Only `iyzipay` is a provider's own code and had no part in ours. Several of our connectors were adapted from
`@rawasi/payments` and `@paykernel`, so a mistake in them could be in both. Checkout.com, Thawani, noon, Geidea,
Paylink, ClickPay and Al Rajhi were not checked this way. None of it shows that a provider accepts a payment: that
takes its sandbox.

A changed order reference still passes in both libraries for Tap and Paymob, because those providers do not sign
it. This library asks the provider again before it believes the reference.

To run it again: [scripts/cross-check](../../scripts/cross-check/README.md).
