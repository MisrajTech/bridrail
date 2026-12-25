# Provider adapter template

Copy this page into your issue or pull request and fill it in. A connector is quick to write once these answers exist, and wrong without them. [Write a connector](../packages/content/guides/en/write-a-connector.mdx) shows a whole one with its tests.

Two rules for every line: **give a source**, and **write "not documented" instead of guessing**. A guess about money is a defect.

## 1. The provider

| Question | Answer | Source |
| --- | --- | --- |
| Name, and the id for the code (lowercase, `my-bank`) | | |
| Countries of the merchant | | |
| Public documentation for servers | | |
| Test system: address, and how somebody gets an account | | |
| Is a test key different from a live key by its form? | | |
| Do you work for this provider or a competitor? | | |

## 2. Money

| Question | Answer | Source |
| --- | --- | --- |
| Is SAR 150.00 written `150.00`, `"150.00"` or `15000`? | | |
| Is KWD 15.000 written `15.000` or `15000`? | | |
| Currencies, only the ones that are documented | | |
| Can money be reserved first and taken later? | | |
| Refunds: full, partial, or only in the dashboard? | | |
| Does a payment show later that it was refunded? | | |

## 3. Statuses

List **every** status of the provider. A status that is not here becomes `unknown`.

| The provider's word | Meaning | In Bridrail |
| --- | --- | --- |
| | The customer still has to pay | `requires_action` |
| | Under review | `processing` |
| | Reserved, not taken | `authorized` |
| | **The money was taken** | `succeeded` |
| | Refused | `failed` |
| | Too late | `expired` |

The other statuses are `partially_refunded`, `refunded`, `voided`, `canceled` and `unknown`.

## 4. The customer

| Question | Answer | Source |
| --- | --- | --- |
| Link, form post, or a script on the shop's page? | | |
| Fields that the provider insists on (name, email, phone, address) | | |
| Payment methods, and whether the page can be limited to one | | |

## 5. When something goes wrong

| Question | Answer | Source |
| --- | --- | --- |
| Does the provider ignore a repeated request with the same key? For which calls? | | |
| Can a payment be found by the shop's own reference? | | |
| How does it say "refused", and with which codes? | | |

List an operation as `idempotent` only if the provider documents it. A wrong entry charges people twice.

## 6. Webhooks

| Question | Answer | Source |
| --- | --- | --- |
| How is the webhook proved: signature, shared secret, encryption? | | |
| The exact bytes or fields that are signed, in their order | | |
| Does the signature cover the amount **and** the shop's reference? If not, the connector reads the payment from the provider | | |
| Is there an event id? Is it signed? | | |
| Is the address set in the dashboard, or sent with each payment? | | |

## 7. Start the code

With the packed SDK installed:

```sh
npx bridrail-fintech new-connector my-bank
node --test my-bank.test.ts
```

It writes a connector for an invented API and its test, and the test passes. Replace one part at a time. Running `.ts` files directly needs Node.js 22.18 or later.

## 8. Before the pull request

- [ ] One provider in one file, with one test.
- [ ] Every request goes through `context.http`, and every one that changes something has `mutation: true`.
- [ ] Amounts go through `toDecimal` and `fromDecimal`. Nothing is divided by 100.
- [ ] A status that nobody knows gives `unknown`.
- [ ] The whole conformance suite passes.
- [ ] The prepared answers come from the documentation. Real ids, keys and names are removed.
- [ ] Code that you took from somewhere is named, with its licence.
- [ ] Known limits are written down in short sentences.
- [ ] The status is `Experimental`.

## 9. The sandbox run

Only this shows that the provider answers as documented. Pay, decline, refund a part and refund the rest, each with a test card. Write down the date, the status at each step, and whatever differed from the documentation. Leave out keys, merchant numbers and names.

A recorded run is evidence, and changes what the project may say about the connector. It does not mean that the provider endorses it.
