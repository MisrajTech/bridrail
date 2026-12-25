---
name: schema-normalization
description: Map a provider's amounts, statuses, ids and errors onto the shared contract without losing meaning.
---

# Schema normalization

## Rules

- **Amounts:** `toDecimal` and `fromDecimal` only. Never multiply by 100.
- **`succeeded`** means money was taken. Held for review is `processing`. Reserved is `authorized`.
- **`unknown`** is for anything you cannot read safely, including "the bank connection broke".
- **`failed`** needs a `failure` with the provider's own code and message.
- **`id`** must stay the same from `create` to `retrieve` to the webhook. If it cannot, say so in `limitations`.
- **`transactionId`** appears once money is reserved or taken, and is what capture, void and refund use.
- **What only one provider has** goes in a typed `export interface <Id>Options`, not in the shared request. Add a field to the shared request only when three providers need it.
- **What the provider cannot do** is left out of the connector. Do not imitate it.

## Check

Add a fixture to `retrieved` for each status in the map, and one for a status that does not exist.
