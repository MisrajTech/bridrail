---
name: bridrail-go-live
description: Use when someone asks whether payments built with bridrail-fintech (Bridrail) are ready for production, wants a launch checklist or a security review of payment code, plans to let an agent or the gateway handle payments, or is about to set PAYMENT_ENVIRONMENT=production (الانتقال إلى الإنتاج، مراجعة قبل الإطلاق). Not for switching to production itself, which only a person does.
---

# Before real money

You review, and a person decides. Do not set `PAYMENT_ENVIRONMENT=production`, do not run a live payment, and do not ask for a live key.

## Rules that are never broken

1. **Amounts are integers in minor units.** 15000 is SAR 150.00 and KWD 15.000. KWD, BHD, OMR, JOD and IQD have three decimals. Never compute money with floats.
2. **The order decides whether a payment is made, not the key.** Give every create, capture, void and refund an `idempotencyKey` made from the order. The SDK forgets it after 24 hours, and by default at every restart: then the same call pays or refunds a second time. So if the order has a `paymentId`, `retrieve` it first and lead the customer back to the same page. Create another only after `failed`, `canceled` or `expired`.
3. **After `error.outcome === 'unknown'` (`ambiguous_outcome`): no retry, no other provider.** Mark the order unresolved. Look first.
4. **Webhooks are verified on the raw bytes,** before any JSON parser.
5. **An order becomes paid only when `isPaid(payment, order)` is true,** in one place, and only from `open` or `unresolved`. The same write sets "to ship". A worker ships and clears it, and shipping is safe to repeat. A customer who comes back proves nothing.
6. **Record refunds with your own order,** before they are sent, and measure them against what was captured. Seven providers never report a refund, so the SDK does not see one made on the provider's own site.
7. **Money that does not fit the order goes to a person.** Another amount: the order becomes `unresolved`, nothing ships, nobody may pay again, and the webhook answers 200. A second payment for a paid order: on a refund list.
8. **No key in browser code, in the repository, in a log or in a chat.** Ask the person to set the variable, never for its value. If somebody pastes a key, do not use it and do not repeat it: tell them to revoke it at the provider and to set a new one themselves.
9. **Run the command line as `npx bridrail-fintech`,** in the project that has the package. Elsewhere `npx` downloads the newest version instead. Never `npx bridrail`: on npm that name is not this project's.

## Steps

1. **Go through [checklist.md](references/checklist.md).** For each point give the file and line that proves it, or write "missing". A point without evidence is missing.
2. **Run what can be run** and read the output:

   ```sh
   npx bridrail-fintech doctor
   npx bridrail-fintech simulate --amount 15000 --currency SAR --reference review_1
   ```

   And the project's own tests, with `PAYMENT_PROVIDER=mock`.
3. **Ask for the sandbox evidence** of each provider: a payment, a refund and a webhook, with dates. All 17 connectors are Experimental, and nobody has recorded a sandbox run. Without the shop's own there is no evidence at all, and the answer is no.
4. **Check refunds separately.** With PayTabs, ClickPay, HyperPay, iyzico, MyFatoorah, Thawani and Al Rajhi, `isPaid` stays true after a full refund. Refunds have to be recorded with the order, before they are sent, each in a row of its own, and measured against what was captured. A refunded order can never count as paid again.
5. **If agents or the gateway are used,** read [agents-and-gateway.md](references/agents-and-gateway.md). An agent gets `refund_payment` only with limits and an approval.
6. **Look for scripts that call the command line.** `--yes` or `--yes=true` executes in production; every other value executes nothing. A script that has to be safe does not have `--yes` in it at all.
7. **Plan the way back** with the person: how payments are turned off, who is called, and that the old provider stays configured for its refunds.

## The report

```
Verdict: ready / not ready
Blocking: each point, with file and line, and what to do
Open: what nobody has checked, such as a real webhook
Checked: each point, with its evidence
For the person: keys to set, addresses to enter in dashboards, decisions
```

**Not ready** if any of these is true: an amount from the browser is charged; a payment is created for an order that already has one, without looking at it first; a change has no `idempotencyKey`; something repeats after an unknown outcome; another amount or a second payment leaves no trace for a person; shipping is not repeated when it fails; a customer can open or pay another customer's order; a webhook is believed without its proof; an order is fulfilled without `isPaid`; refunds are not recorded with the order; a key is in the repository or the browser; there is no sandbox evidence; the checkout components show IQD.

## Limits of this review

- It does not make anybody compliant. Never write "PCI DSS compliant" or "SAMA approved". Which rules apply is for the acquirer, an assessor or a lawyer to say.
- The SDK is 0.2.1, an early release, and nobody independent has reviewed it. Say so in the report.

## Done when

- Every point of the checklist has evidence or is listed as missing.
- The person has the report, and has decided. You have changed nothing in production.
