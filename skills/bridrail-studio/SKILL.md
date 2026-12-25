---
name: bridrail-studio
description: Use when someone wants to design, restyle or extend a Bridrail checkout by talking, without writing code (صمّم صفحة الدفع، غيّر الألوان، أضف جدول الطلبات), when a project has a bridrail.design.json, or when the Bridrail MCP server (bridrail-fintech-mcp) is connected and somebody asks for colours, layout, words, a payment provider, a page with orders, or the code for their stack. Not for a checkout that is written by hand (bridrail-checkout-ui).
---

# Design a checkout by talking

The person says what they want. You change one small file, show the page, and write the code when they are content. They write nothing by hand.

Everything they choose is in `bridrail.design.json`, in the root of their project. It holds choices only: no key, no customer, no order. Read it before you ask anything, and never ask twice for what it says.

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

## With the MCP server

1. **Begin** with `start_design`. Pass what the person already said and their language. Ask the questions that come back, at most two at once, in plain words with the options beside them.
2. **Change** with the tool that is made for it:

   | They want | Tool |
   | --- | --- |
   | Another provider, method, language, currency, template or stack | `update_design` |
   | Colours, corners, dark mode, the look of their site | `set_theme`, with `fromProject` to take it from their own CSS |
   | To add, move or remove a piece of the page | `edit_layout` |
   | Other words | `set_words` |
   | To see their orders as a table, cards, a chart or a timeline | `add_data_view` |
   | To know what there is | `list_options` |

3. **Show** it with `preview_design` after every change that can be seen. Say what changed in one sentence, then ask.
4. **Say what would be written** with `generate_code`. Name the files that would change, and get a yes before `write_code`.
5. **Write** with `write_code`. If it kept files that were changed by hand, show the difference and ask. Pass `overwrite` only for files that the person named. Copies of what was replaced are in `.bridrail/backup`.
6. **Prove** it with `run_checks`. If it says `running`, call it again with the same steps. If a test fails, mend it before you call anything finished.

Do not read JSON or tool names to the person. "The button is green now" is an answer; `theme.accent` is not.

## Without the MCP server

1. Read or create `bridrail.design.json`. Every field and value is in [design.md](references/design.md).
2. Change only what was asked for.
3. The visual studio on the Bridrail site opens the same file and gives the same code. Without it, write the code with the skill `bridrail-checkout-ui`, and take the choices from the file.

## Words that people use

| They say | It means |
| --- | --- |
| "Make it calmer" | `theme.motion` is `calm`, and fewer blocks |
| "Like our site" | `set_theme` with `fromProject` |
| "Pay in 4" | A provider that offers it, and `methods.split` |
| "In a window on top of the page" | `placement`: `sheet`, `side` or `floating` |
| "Reserve now, charge when we send it" | `capture` is `later` |
| "Our own arrangement" | `mode` is `blocks`, then `edit_layout` |

## Done when

- The person has seen the page in each of its languages, and said yes.
- `run_checks` passed after the last change, or you said which part did not run, and why.
- Pages with orders stay closed until the person has said who may open them, and that check is written in the code.
- The person knows which variables they enter in `.env` themselves, and that a payment, a refund and a webhook with their own test account come before selling. Provider connectors are Experimental.

Do not say that using this makes a shop compliant with PCI DSS. Which questionnaire applies is for the acquirer or an assessor to say.
