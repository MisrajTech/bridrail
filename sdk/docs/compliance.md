# Security standards and local rules

What this library does towards each, and what stays with you. This is not legal advice, and the project makes no claim
of compliance or certification. Read 2026-12-23.

## PCI DSS 4.0.1

Card numbers go from the customer's browser to the provider. The library refuses requests that contain one, in any
text but an address of a page, and has no field for it.

| How the customer pays | Providers | What it means for you |
| --- | --- | --- |
| Redirect to the provider's page | All, unless you choose one of those below | Your page has no card form |
| The provider's fields in frames of its own, and a one-time token (`cardToken`) | Tap, Checkout.com | Your page cannot read the frames. Scripts on that page still matter: they could show a false form |
| The provider's form inside your page (`widget`) | HyperPay, and Moyasar with `cardForm: 'here'` | Scripts on that page matter. Moyasar's fields are not in a frame, so such a script could read them |
| Your page posts a signed form (`form`) | Amazon Payment Services | The form has no card fields; the provider's page does |

Since 2025, SAQ A asks merchants with an embedded payment form to confirm that their page is not open to script attacks.
The PCI council's [FAQ 1588](https://www.pcisecuritystandards.org/faqs/1588/) gives two ways: techniques like those in
requirements 6.4.3 and 11.6.1, or a confirmation from the provider about its form. For HyperPay and
Moyasar that is worth asking about. The library passes on the script's `integrity` hash when HyperPay sends one, and has its
own for Moyasar's: use them. Which questionnaire applies to
you is for your acquirer or assessor to say.

## Saudi Arabia

- **SAMA.** Its [rules for e-commerce payment support providers](https://rulebook.sama.gov.sa/en/node/10245) of 24 July 2024
  treat linkage and technical support as a supporting service that needs no SAMA licence at this time. They need Saudi
  Payments' technical permits, and may not sign up merchants or settle funds. Using this library for **your own** shop is a
  different thing from offering it to **other** merchants. If you do the second, read those rules first.
- **Personal data (PDPL).** The library stores no customer data. It sends the provider what you put in the request. The
  gateway's state directory and any `store` hold payments as the providers return them, for 24 hours, and amounts of refunds
  for 400 days. The audit log has references and
  amounts, so do not put personal data in `reference`.
- **ZATCA e-invoicing** is not part of this library. `amount` is what was paid; the invoice is made elsewhere.

## Other countries

Each provider signs merchants under its own licence: the Central Bank of the UAE, of Kuwait, of Bahrain, and so on. The
library adds no party to the flow of money.

## Controls

| Control | Where |
| --- | --- |
| Least privilege for callers, with limits, expiry and separate approval | [agents.md](agents.md) |
| Separation of duties: the gateway cannot approve | `src/policy.ts` |
| Tamper-evident audit log, written before money moves | [agents.md](agents.md#the-audit-log) |
| Replay protection for payments and webhooks | [safety.md](safety.md), [webhooks.md](webhooks.md) |
| Secrets kept out of errors, logs, tool results and printed clients | [SECURITY.md](../SECURITY.md) |
| No runtime dependencies in the SDK; pinned CI actions; reproducible package; SBOM; provenance on release | `.github/workflows` |

Not covered: key rotation, encryption of the state directory, TLS termination, and shipping logs off the machine. Use what
your platform has for them.
