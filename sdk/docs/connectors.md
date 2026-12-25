# Writing a connector

A connector is one object in one file. It turns a shared request into the provider's, and the provider's answer into
a shared one. Retries, failover, idempotency, validation and secrets are the core's job.

## Start

In your own project, for a provider you need now:

```sh
npx --no-install bridrail-fintech new-connector my-bank
node --test my-bank.test.ts
```

```js
import myBank from './my-bank.ts';
new Payments({ provider: 'my-bank', connectors: [myBank], credentials: { … } });
```

To contribute it, run the same command in a clone of this repository (`node src/cli.ts new-connector my-bank`), then
`npm run generate && npm test`. The provider list is generated from the files, so nothing else is edited.

The scaffold is a complete connector for a made-up API. Its tests pass, so you can replace one part at a time.

## The parts

| Part | Notes |
| --- | --- |
| `credentials` | One is `primary`: it is what `apiKey` fills in. Mark public ones `secret: false` |
| `capabilities` | Only what the code does. The suite compares the two |
| `requires` | Request fields the provider insists on: `'customer.email\|customer.phone'` means either |
| `checkCredentials`, `checkRequest` | Return a reason to refuse, before anything is sent |
| `create`, `retrieve` | Required |
| `capture`, `void`, `refund`, `retrieveRefund`, `findByReference`, `chargeSavedCard`, `verifyWebhook` | Leave out what the provider cannot do |

`context` gives you `credentials`, `environment`, `now()` and two functions that matter:

**`context.http({ url, json, mutation, headers })`** Set `mutation: true` on anything that changes something. A lost answer
then becomes `ambiguous_outcome` instead of a retry. Refused credentials, rate limits and server errors are already
thrown for you; every other answer comes back for you to read. Send everything through it: `simulate` runs your `create`
with a transport that goes nowhere, and a client of your own would really be called. A simulation answers requests without `mutation`, such as a login, with made-up words
and shows the first one that has it. If you encrypt the body, pass the plain one as `shown`, without secrets.

**`context.fail(response, message, { code, providerCode })`** makes the error, with secrets removed. Use
`code: 'ambiguous_outcome'` when the provider accepted a change but did not say what came of it. An error without a `code` for an
answer that was accepted counts as unknown too.

## Rules

1. Convert money with `toDecimal` and `fromDecimal`. KWD, BHD, OMR, JOD, IQD, TND and LYD have three decimals.
2. A status you do not know is `unknown`.
3. Compare secrets with `sameSecret`. Get the webhook secret with `webhookSecret()`, which refuses an empty one.
4. If the webhook's signature does not cover the amount, read the payment from the provider before reporting it.
5. Put ids in URLs with `encodeURIComponent`.
6. Set `idempotent` only for operations where the provider documents it: after a lost answer the same request is sent again there.
7. Set `reportsRefunds: false` if a payment still looks paid after it was refunded. Give `paymentId` with a refund wherever the provider
   names its payment.
8. Make a webhook's id from what is signed, with `eventId(…)`. Leave it empty if there is none: then its content is its id.
9. What only this provider has goes in `export interface MyBankOptions`, and becomes `providerOptions['my-bank']`.

## The conformance suite

`conformanceCases(fixture)` returns named cases for any test runner. They cover: ids and references that survive the round
trip, every status you list, lost answers, failover, refused credentials, over-refunds, repeated refunds, forged
webhooks and missing secrets.

Passing means the connector behaves like the others **if the provider answers like the fixtures**. Only a sandbox run
shows that it does: see [`skills/sandbox-validation`](../skills/sandbox-validation/SKILL.md).
