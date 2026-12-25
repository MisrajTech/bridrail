# Threat model

What is worth protecting: money, the truth about whether an order is paid, provider credentials, customers' details.
Card numbers are not on the list because they never arrive: the customer types them on the provider's page, or in its own
frames. What those frames report to the checkout is names of networks and states of fields; anything with a digit in it is
dropped (`card.ts`), and a test searches every message and the page for digits.

## Who might attack, and what answers it

| Attack | Answer | Tested in |
| --- | --- | --- |
| A customer changes the price in the browser | The amount comes from `order()`. The browser only says which total was seen, and a different one stops the payment | `checkout.test.ts` |
| A customer claims to have paid: a forged return, a forged webhook | Neither is believed. The provider is asked, and amount and currency have to match | `checkout.test.ts`, `fuzz.test.ts` |
| A genuine webhook is sent twice, late, or for another order | Handled once; the provider is asked for the present state; the reference is read from the provider where it is not signed | `web.test.ts`, `integrity.test.ts` |
| Another website makes the customer's browser pay or change the address | Only JSON from the shop's own origin is taken | `checkout.test.ts` |
| Somebody with the link to an order reads saved addresses | The shop decides by the request; the example gives them to their owner only | `browser-test.mjs` |
| A script floods the checkout | Limits on body, tries for each order, and questions to the provider. Limits by address belong in front of the shop | `integrity.test.ts` |
| A stolen or misled agent spends money | Grants, limits for each day, signed approvals, an audit log that shows changes | `engine.test.ts`, `agents-2026-12-23.md` |
| One tenant of a gateway reads or blocks another's payments | Keys belong to their caller; scope by provider and reference prefix, checked before anything is said about a payment; a refund has to be shown to belong to a payment in scope | `resilience.test.ts`, `engine.test.ts`, `issues.test.ts` |
| A payment is refunded twice: by its two ids, by two people, by two servers, after a lost answer | One total for each payment, written before the refund is sent | `issues.test.ts`, `stores.test.ts` |
| A genuine webhook is sent again under invented ids | Ids are made from what is signed, or from the content; the payment is read from the provider | `issues.test.ts` |
| Guessing gateway keys | 256 random bits, compared in constant time, and counted | `resilience.test.ts` |
| A card token that is sent again, or for another provider than the one shown | One use, by the provider's rule; the route takes a token only with the form it offered, and only while no other try is open. A used one is answered with `card`, not tried elsewhere | `card-fields.test.ts`, `entry.test.ts` |
| Another script in place of a provider's | Its address is written in the package. Moyasar's and HyperPay's are checked by their hash; Tap and Checkout.com publish none | `forms.mjs` |
| Script injection through names, notes or errors | Elements set text and attributes, never markup; tested under `default-src 'none'` | `templates.mjs`, `frameworks.mjs` |
| A malicious dependency | There is none at run time. Development tools are pinned, and CI audits them | `packaging.test.ts` |

## OWASP API Security Top 10 (2023)

| Risk | Where it stands |
| --- | --- |
| 1 Object level authorization | Gateway: grants by provider and reference prefix. Checkout: `order(id, request)` is the shop's to decide |
| 2 Authentication | Bearer keys, stored as hashes; provider webhooks by signature or shared secret |
| 3 Property level authorization | Unknown fields are refused; fields that only an operator may set are not in an agent's schema |
| 4 Resource consumption | Body limits, timeouts, counted requests, capped tries. Memory for counters is bounded |
| 5 Function level authorization | Every operation that moves money is granted by name |
| 6 Sensitive business flows | Spending limits and approvals; one charge for each order |
| 7 Server side request forgery | Provider hosts are fixed; redirects are not followed; the forwarding address is configuration |
| 8 Misconfiguration | No key, no start; test keys refused in production where they can be told apart |
| 9 Inventory | One contract; OpenAPI is made from it, and CI fails if it is out of date |
| 10 Unsafe use of other APIs | Answers are parsed strictly; what is unclear becomes `unknown`, never `paid` |

## What is left

- **PCI DSS.** Redirecting to the provider's page keeps card data away from your servers. A card typed in your
  page (`card: 'here'`) is different, most of all with Moyasar and HyperPay, whose forms run in the page itself: scripts on that
  page matter. Keep it free of other people's. Which questionnaire applies is for you and your acquirer to settle.
- **Whoever holds the credentials** can move money without this library.
- **A provider that is wrong** about its own payments. `reconcile_payments` compares, and people decide.
- **Nobody independent has reviewed this yet.** Everything here was tested by those who wrote it.
