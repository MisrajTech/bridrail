# Checklist

## Money

- [ ] Amounts are integers in minor units from the order to the SDK. No `parseFloat`, no `* 100`. Test one currency with three decimals if the shop has one.
- [ ] Amount and currency come from the server's order.
- [ ] **An order that has a payment id is looked up before anything is created.** Run it: press pay, restart, press pay again. It has to be the same payment. After 24 hours too.
- [ ] Of two servers that start a payment for one order at once, one does. The write that claims the order decides.
- [ ] A process that died while it started a payment leaves the order unresolved, not free to pay.
- [ ] Every `create`, `capture`, `void`, `refund` and `chargeSavedCard` has an `idempotencyKey` that is the same when the code runs again. Not a timestamp, not a random value.
- [ ] A new attempt after a decline has a new key.
- [ ] With several servers, or more than 50,000 changes a day, `store` is shared. The one in memory forgets.
- [ ] `outcome: 'unknown'` ends in a state that a person or a job looks at. Search for retry helpers, queue settings and `catch` blocks around payments.
- [ ] Nothing outside the SDK tries another provider.
- [ ] Orders turn to paid in one function, after `isPaid(payment, order)`, with `WHERE status IN ('open', 'unresolved')`. A shipped or canceled order never turns back to paid.
- [ ] The same write sets "to ship". A worker ships and clears it. Let the warehouse fail once in a test: the order has to be shipped by the next run. Shipping twice for one order number does no harm.
- [ ] Another amount than the order's, smaller or larger: `unresolved`, not shipped, nobody can pay again, a person is told.
- [ ] A second payment for a paid order is on a refund list that somebody reads.
- [ ] Ending an attempt has the payment that was looked at in its condition, so that a slow page cannot erase a newer payment.
- [ ] Money that was reserved: the order keeps what was captured, and a lost answer to reserving or taking makes it unresolved.

## Refunds

- [ ] Every refund is written on the order before it is sent, and the sum is checked against **what was captured**, in one transaction that locks the order.
- [ ] The result changes one refund, by its number. Nothing writes back a list that was read before. Test two refunds at once.
- [ ] A refunded order is never turned back to paid, by a webhook or by a page.
- [ ] `pending` and unknown refunds are on a list that somebody reads.
- [ ] The support team knows which providers return only the full amount (Thawani, Al Rajhi) or only in the dashboard (Paylink).

## Webhooks

- [ ] The route gets raw bytes. A changed body gives 401.
- [ ] The secret is set for production, and the address is entered in the provider's dashboard where needed.
- [ ] A failure in the handler does not answer 2xx.
- [ ] A job asks for orders that stay open.

## Whose order is it

- [ ] Paying, looking at and returning to an order checks that it belongs to the customer who asks, or its number cannot be guessed. In the checkout that is `order(id, request)`.
- [ ] The refund function is only within reach of staff.

## Keys and data

- [ ] Keys are only in the server's environment. Search the repository, its history and the built browser files, by names of files and commits only: `bridrail-integrate` has the command. A key that was ever committed or pasted in a chat is revoked, not only removed.
- [ ] Test and live keys are apart. For some providers the SDK cannot tell one from the other, such as PayTabs, ClickPay, noon, Geidea, Paylink, Tamara and Al Rajhi: check by hand.
- [ ] No card number in any field. The SDK refuses one only in fields whose name looks like a card field. In `reference`, `description` or a name it goes through.
- [ ] No personal data in `reference`. It is in logs, in the audit log and at the provider.
- [ ] If the card is typed in the shop's own page (`card: 'here'`), no other script runs there.

## Providers

- [ ] For each one: a payment, a refund and a webhook in its sandbox, by this shop, with date and result.
- [ ] Its limits and `knownIssues` were read, and handled.
- [ ] The merchant account has the methods that the page offers.

## Running it

- [ ] `PAYMENT_ENVIRONMENT=production` is set on the live server and nowhere else. The default is the sandbox.
- [ ] Alerts on `ambiguous_outcome`, `authentication_error` and rejected webhooks. `onTrace` and `createMetrics` give the numbers, without customer data.
- [ ] A key that is refused stops all payments, because it does not fail over. Somebody is told at once.
- [ ] Payments are compared with the provider's records every day: `npx bridrail-fintech reconcile-payments`, up to 50 at a time.
- [ ] The first live payment is small, made by the person, refunded, and followed to the bank statement.
