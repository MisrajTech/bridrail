# Support

| You have | Go to |
| --- | --- |
| An error code or a failed payment | [Errors](packages/content/docs/en/errors.mdx), and `nextStep` in the error itself |
| A question about how something works | [Documentation](packages/content/docs/en/introduction.mdx) and [guides](packages/content/guides/en/first-payment.mdx) |
| A question that the documentation does not answer | Discussions, category **Q&A** |
| A defect that you can repeat | An issue, form **Bug** |
| A page that is wrong or unclear | An issue, form **Documentation** |
| A provider that is missing, or a sandbox run | An issue, form **Provider adapter** |
| A weakness in security | A private report. See [SECURITY.md](SECURITY.md) |
| A problem with somebody's behaviour | See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) |
| A commercial question, or anything else | [hello@misraj.ai](mailto:hello@misraj.ai) |

You may write in English or Arabic.

## A payment is stuck right now

Bridrail holds no money and sees none of your payments. Nobody here can release, return or find one.

1. **Ask your provider.** Its dashboard shows what happened, and your contract is with it.
2. **Have your own records ready:** the order, `payment.id` and `reference`.
3. **If an answer was lost,** read [Not charging twice](packages/content/docs/en/unknown-outcomes.mdx) before anybody presses a button again.

If you are a customer of a shop, write to that shop. Bridrail does not know who you are.

## Write a report that can be answered

- The version: `npx bridrail-fintech --version`.
- The provider, and whether it was the sandbox or production.
- The error as JSON. `JSON.stringify(error)` has the code, the outcome and the next step, and leaves out your keys.
- The smallest file that shows it. With the `mock` provider, others can run it without an account.

Leave out keys, card numbers and customer details. Look through `payment.raw` with care: it is the provider's full answer and can name a person.

The issues and discussions are at <https://github.com/MisrajTech/bridrail>.

## What is not offered

There is no support contract, no promised response time and no telephone number. The software comes without a warranty, as the [licence](LICENSE) says.
