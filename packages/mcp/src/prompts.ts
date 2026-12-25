import type { Data } from './data.ts';
import { FRAMEWORKS } from './integrations.ts';
import { Problem } from './problem.ts';

interface Argument { name: string; description: string; required: boolean; values?: readonly string[] }
interface Prompt { name: string; title: string; description: string; arguments: Argument[]; text: (given: Record<string, string>, data: Data) => string }

const SAFETY = `Keep these rules, whatever else changes:
- Amounts are integers in minor units. SAR has two decimals; KWD, BHD, OMR and JOD have three.
- Every create, capture, void and refund has an idempotencyKey made from the order. It only catches a repeat within 24 hours, and by default until a restart. So if the order has a payment id, retrieve that payment first and lead back to it. Create another only after failed, canceled or expired.
- Paid and "to ship" are one write, only from open or unresolved. A worker ships, and shipping is safe to repeat.
- Money that does not fit the order (another amount, a second payment) makes it unresolved or goes on a list that a person reads. The webhook still answers 200.
- After error.outcome === "unknown" (ambiguous_outcome): no retry, no other provider. Mark the order unresolved and look first.
- Webhooks are verified on the raw bytes, before any JSON parser.
- Fulfil only when isPaid(payment, order) is true.
- Record every refund with your own order, before it is sent, each in its own row, and measure it against what was really taken. 7 providers never report a refund that was made on their own site.
- Fulfilment is safe to repeat: a webhook can arrive again.
- Run the command line as \`npx bridrail-fintech …\`, in the project that has the package: elsewhere npx downloads the newest version. Never \`npx bridrail\`: on npm that name is not this project's.
- If somebody pastes a key: do not use it and do not repeat it. Tell them to revoke it at the provider and to set a new one themselves.
- No key in browser code, in the repository, in a prompt or in a call to this server.`;
const language: Argument = { name: 'language', description: 'Language to answer in: en or ar. Default en.', required: false, values: ['en', 'ar'] };
const framework: Argument = { name: 'framework', description: `One of ${FRAMEWORKS.join(', ')}.`, required: false, values: FRAMEWORKS };
const provider = (required: boolean): Argument => ({ name: 'provider', description: 'Provider id, such as moyasar. "mock" works offline.', required });
const answerIn = (given: Record<string, string>) => (given['language'] === 'ar' ? 'Answer in clear modern standard Arabic. Keep code, SDK names and "Bridrail" in Latin script.\n\n' : '');

export const prompts: Prompt[] = [
  {
    name: 'integrate_payments', title: 'Accept payments', description: 'Add payments to this project with the bridrail-fintech SDK, from an empty project to a tested payment.', arguments: [framework, provider(false), language],
    text: (given) => `${answerIn(given)}Add payments to this project with the bridrail-fintech SDK.

1. Look at the project: its framework, where orders are kept, and how it is tested.${given['framework'] ? ` The framework is ${given['framework']}.` : ''}
2. Call get_provider for "${given['provider'] ?? 'mock'}" and read what it requires, its limitations and its knownIssues.
3. Call generate_integration with task "accept-payment" (or "checkout-ui" if the project needs a ready-made checkout). Write the files, and replace the in-memory orders with the project's own.
4. Test offline with PAYMENT_PROVIDER=mock: a payment, a second identical request, a forged webhook, and the amounts that end in 01, 91 and 92.
5. Tell me which environment variables I have to set. Do not ask me for their values.

${SAFETY}`,
  },
  {
    name: 'add_webhooks', title: 'Receive webhooks', description: 'Add a verified webhook route that settles orders once.', arguments: [framework, provider(false), language],
    text: (given) => `${answerIn(given)}Add a webhook route for payments to this project.

1. Call generate_integration with task "webhooks"${given['framework'] ? ` and framework "${given['framework']}"` : ' and the framework of this project'}${given['provider'] ? ` for provider "${given['provider']}"` : ''}.
2. Mount the route before any body parser. Connect it to the project's own orders.
3. Prove it with tests: a genuine event, the same event twice, a changed body, and a missing signature. signMockWebhook in bridrail-fintech/testing signs a body for the mock provider.
4. Call get_provider and tell me where the webhook address and its secret are set for my provider.

${SAFETY}`,
  },
  {
    name: 'debug_payment_error', title: 'Find out what went wrong', description: 'Work through a payment error without charging anybody twice.', arguments: [{ name: 'code', description: 'error.code, such as ambiguous_outcome.', required: true }, { name: 'outcome', description: 'error.outcome: unknown or not_processed.', required: false, values: ['unknown', 'not_processed'] }, language],
    text: (given) => `${answerIn(given)}A payment failed with the code "${given['code']}"${given['outcome'] ? ` and the outcome "${given['outcome']}"` : ''}.

1. Call explain_error with it. If the money may have moved, change nothing and repeat nothing until the payment has been looked up.
2. Find the place in this project where the error comes from and how it is handled now.
3. If it is about routing or a refused request, reproduce it with simulate_payment, using made-up order data.
4. Explain the cause and propose the smallest change, with a test that fails before it.

${SAFETY}`,
  },
  {
    name: 'add_provider', title: 'Add or change a provider', description: 'Add a second payment provider or move to another one, and test failover.', arguments: [{ ...provider(true), description: 'Id of the provider to add, such as tap.' }, language],
    text: (given) => `${answerIn(given)}Add the payment provider "${given['provider']}" to this project.

1. Call get_provider for it. If its status is Planned, stop and tell me: there is no connector. Tell me its knownIssues.
2. Compare what it requires with what the code sends now (customer, billing, items, returnUrl), and list what is missing.
3. Call validate_config with the new routing, without credentials, and simulate_payment for two or three typical amounts and currencies.
4. Make the change. The old provider stays configured until its last refund is possible, because a payment id names its provider and refunds go back through it.
5. Tell me which environment variables to set. Do not ask me for their values.

${SAFETY}`,
  },
  {
    name: 'review_before_live', title: 'Review before going live', description: 'Check a payment integration against the money-safety rules before it takes real money.', arguments: [language],
    text: (given) => `${answerIn(given)}Review the payment integration in this project before it takes real money. Change nothing yet.

For each point, give the file and line that proves it, or say that it is missing:
1. Amounts are integers in minor units from the order to the SDK, also for currencies with three decimals.
2. The amount comes from the server's own order and never from the browser.
3. Every change has an idempotencyKey that stays the same when the code runs again. An order that has a payment id is looked up before anything is created, because keys are forgotten after a day and at a restart. Several servers share a store.
4. Another amount, a second payment and outcome "unknown" end in a state that a person or a job looks at. No loop retries it, and no code tries another provider.
5. Webhooks are verified on raw bytes. A repeated event changes nothing.
6. An order turns to paid in one place, after isPaid, together with "to ship", and only from open or unresolved. A worker ships. A page or webhook checks whose order it is. Refunds are recorded with the order, and a refunded order can never count as paid again.
7. No key is in the repository, in browser code or in a log.
8. An agent's grant with refund_payment has limits and an approval, and no script passes --yes to the command line without a person's decision.
9. The knownIssues that get_provider lists for each provider are handled.
10. A payment, a refund and a webhook went through the provider's own sandbox. Connectors are Experimental until you have seen this.

Then call search_docs for "going live" and compare with that page. Do not say that anything is PCI DSS compliant: that is for the acquirer or an assessor to say.

${SAFETY}`,
  },
];

export const listedPrompts = prompts.map(({ name, title, description, arguments: given }) => ({ name, title, description, arguments: given.map(({ name: argument, description: about, required }) => ({ name: argument, description: about, required })) }));

export function getPrompt(name: string, given: Record<string, string>, data: Data) {
  const prompt = prompts.find((entry) => entry.name === name);
  if (!prompt) throw new Problem('unknown_prompt', 'There is no prompt with this name.', `Prompts: ${prompts.map((entry) => entry.name).join(', ')}.`);
  for (const argument of prompt.arguments) {
    const value = given[argument.name];
    if (argument.required && !value) throw new Problem('invalid_input', `${argument.name} is required.`, argument.description);
    // The value becomes part of the instructions a model reads, so only plain ids are let in.
    if (value !== undefined && (argument.values ? !argument.values.includes(value) : !/^[a-z0-9_-]{1,60}$/.test(value))) throw new Problem('invalid_input', `${argument.name} is not valid.`, argument.description);
  }
  if (Object.keys(given).some((key) => !prompt.arguments.some((argument) => argument.name === key))) throw new Problem('invalid_input', 'There is an argument that this prompt does not know.', `It takes: ${prompt.arguments.map((argument) => argument.name).join(', ')}.`);
  return { description: prompt.description, messages: [{ role: 'user' as const, content: { type: 'text' as const, text: prompt.text(given, data) } }] };
}
