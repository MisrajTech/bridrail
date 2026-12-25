---
name: payment-api-analysis
description: Turn a provider's API documentation into the facts a connector needs, marking what is confirmed and what is assumed.
---

# Payment api analysis

## Answer each question, with a link

- **Money:** minor units or decimals? Number or text? What about three-decimal currencies? Any rule on the last digit?
- **Identity:** which id does `create` return, which does the webhook carry, which does a refund need? They are often three different ids.
- **Reference:** where does the merchant's own reference go in, and where does it come back?
- **Status:** the full list, including held, partially refunded and expired. Which mean money moved?
- **Uncertainty:** which answers mean "we do not know"? Is there an idempotency key, for which operations, for how long? Can a payment be found by reference?
- **Errors:** does a refusal arrive as HTTP 200?
- **Webhooks:** what exactly is signed, with which key, in which encoding? Is the amount covered? Is there a timestamp?
- **Refunds:** immediate or later? Partial? Is there a refund object?

## Rules

- Anything the documentation does not say becomes a line in `limitations`, not a guess in code.
- If a wrong guess would change an amount, leave that country or currency out. Paymob Oman is left out for this reason.
