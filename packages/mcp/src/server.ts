import { ProtocolError, ProtocolErrorCode, Server, type CallToolResult } from '@modelcontextprotocol/server';
import { isPaymentError } from 'bridrail-fintech';
import { validate } from 'bridrail-fintech/agent';
import { SITE, type Data } from './data.ts';
import { Problem } from './problem.ts';
import { getPrompt, listedPrompts } from './prompts.ts';
import { listResources, readResource, resourceTemplates } from './resources.ts';
import { findSecret } from './secrets.ts';
import { tools, type Tool } from './tools.ts';

export const SERVER_VERSION = '0.2.1';
/** For the arguments of one call, as JSON. No tool needs more than a configuration file. */
export const MAX_ARGUMENT_CHARACTERS = 24_000;

const INSTRUCTIONS = `Bridrail: documentation and dry runs for bridrail-fintech, a payment SDK for the GCC and Middle East. Everything here is read-only or simulated. No tool can move money, call a payment provider or use a credential.

Usual order: search_docs or get_provider to learn, generate_integration for code, validate_config and simulate_payment to check it, explain_error when something fails. Tools take English and Arabic.

- Never send a key, token, password or card number, not even a test key. Such a call is refused.
- Amounts are whole minor units: 15000 is SAR 150.00 and KWD 15.000.
- After ambiguous_outcome never repeat a payment and never try another provider. Look first.
- All connectors are Experimental: tested against prepared answers, not in a provider's sandbox. Say so when you recommend one.
- The packages are bridrail-fintech and bridrail-fintech-checkout, on npm. The Python client is bridrail-fintech on PyPI, imported as bridrail. The clients for Go, Rust, PHP, Java and Ruby are source code, in no package index. Run the command line as \`npx bridrail-fintech …\`, in the project that has the package: elsewhere npx downloads the newest version. Never \`npx bridrail\`: on npm that name is not this project's.
- get_provider lists knownIssues. 7 providers never report a refund, so refunds are made through the SDK and recorded with the order.
- An idempotencyKey is forgotten after 24 hours, and by default at a restart. Look at the payment an order already has before you create another.`;

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const listedTools = tools.map(({ name, title, description, inputSchema, outputSchema }) => ({ name, title, description, inputSchema: { ...inputSchema, type: 'object' as const }, outputSchema: { ...outputSchema, type: 'object' as const }, annotations: { title, ...annotations } }));

/** Before anything else looks at the input. What is found is neither repeated nor logged. */
export function refuseSecrets(value: unknown, where: string): void {
  const found = findSecret(value, where);
  if (!found) return;
  throw new Problem('secret_refused', `The call was refused: it has what looks like ${found.kind} (in ${found.where}). It was not used and not logged.`, 'Send the call again without it. No tool here needs a credential, a card number or a long id: use a short made-up reference such as order_123. If it was a real key, it has now left your machine: tell the person to revoke it at the provider and to set a new one. Do not repeat it.');
}

const withoutUndefined = (value: Record<string, unknown>): Record<string, unknown> => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

/** The tool for a call, after its input was searched for secrets and checked. `searched` is what the search looks at, if not all of it. */
export function admit<T extends { name: string; inputSchema: Tool['inputSchema'] }>(all: readonly T[], name: string, given: unknown, searched = given): T {
  const size = JSON.stringify(given ?? {}).length;
  if (size > MAX_ARGUMENT_CHARACTERS) throw new Problem('too_large', `The arguments have ${size} characters. The limit is ${MAX_ARGUMENT_CHARACTERS}.`, 'Send only what the tool needs.');
  refuseSecrets(name, 'the name of the tool');
  refuseSecrets(searched, 'arguments');
  const tool = all.find((entry) => entry.name === name);
  if (!tool) throw new Problem('unknown_tool', 'There is no tool with this name.', `Tools: ${all.map((entry) => entry.name).join(', ')}.`);
  const issues = validate(tool.inputSchema, given ?? {});
  if (issues.length > 0) {
    throw new Problem('invalid_input', issues.slice(0, 8).map(({ path, message }) => `${/^[\w.[\]()-]{1,80}$/.test(path) ? path : 'A field'} ${message}`).join('; '), 'Correct the arguments as the message says. tools/list has the schema.');
  }
  return tool;
}

/** One tool call. Problems come back as results, so that the model reads them and can act. */
export async function callTool(data: Data, name: string, given: unknown): Promise<CallToolResult> {
  let sourceUrl = `${SITE}/en/docs/agents`;
  try {
    sourceUrl = tools.find((entry) => entry.name === name)?.page ?? sourceUrl;
    const tool = admit(tools, name, given);
    const result = withoutUndefined({ ...await tool.run(given ?? {}, data), sdkVersion: data.sdkVersion });
    return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
  } catch (error) {
    const problem = error instanceof Problem ? error
      : isPaymentError(error) ? new Problem(error.code, error.message, error.nextStep)
        : new Problem('internal_error', 'The server made a mistake. Nothing was sent anywhere.', 'Try again with simpler arguments. If it happens again, report the tool and the shape of the arguments, without any secret.');
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: problem, sourceUrl, sdkVersion: data.sdkVersion }) }] };
  }
}

/** The same for resources and prompts, where a problem is an error of the protocol. */
function answer<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (error instanceof Problem) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `${error.message} ${error.nextStep}`, { code: error.code });
    throw new ProtocolError(ProtocolErrorCode.InternalError, 'The server made a mistake');
  }
}

/**
 * A server for one connection or one HTTP request. It keeps nothing. It uses the SDK's low-level `Server` because the
 * arguments have to be searched for secrets before anything validates them and writes their names into an error.
 */
export function createServer(data: Data): Server {
  const server = new Server({ name: 'bridrail', title: 'Bridrail', version: SERVER_VERSION, websiteUrl: SITE }, {
    capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: INSTRUCTIONS,
    // The answers change only with a new build.
    cacheHints: Object.fromEntries(['tools/list', 'prompts/list', 'resources/list', 'resources/templates/list', 'resources/read', 'server/discover'].map((method) => [method, { ttlMs: 3_600_000, cacheScope: 'public' as const }])),
  });
  server.setRequestHandler('tools/list', () => ({ tools: listedTools }) as never);
  server.setRequestHandler('tools/call', ({ params }) => callTool(data, params.name, params.arguments));
  server.setRequestHandler('resources/list', () => ({ resources: listResources(data) }));
  server.setRequestHandler('resources/templates/list', () => ({ resourceTemplates }));
  server.setRequestHandler('resources/read', ({ params }) => answer(() => { refuseSecrets(params.uri, 'the address'); return readResource(data, params.uri); }));
  server.setRequestHandler('prompts/list', () => ({ prompts: listedPrompts }));
  server.setRequestHandler('prompts/get', ({ params }) => answer(() => { refuseSecrets(params.name, 'the name'); refuseSecrets(params.arguments, 'arguments'); return getPrompt(params.name, params.arguments ?? {}, data); }));
  return server;
}
