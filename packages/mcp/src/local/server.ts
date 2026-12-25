// The server for one project on the person's own computer: the tools that build, and the documentation tools beside them.
import { ProtocolError, ProtocolErrorCode, Server, type CallToolResult } from '@modelcontextprotocol/server';
import { SITE, type Data } from '../data.ts';
import { Problem } from '../problem.ts';
import { listResources, readResource, resourceTemplates } from '../resources.ts';
import { admit, callTool, refuseSecrets, SERVER_VERSION } from '../server.ts';
import { tools as allDocs } from '../tools.ts';
import { DATA_COLUMNS, start } from './builder.ts';
import { listedLocalPrompts, localPrompt } from './prompts.ts';
import { Project } from './project.ts';
import { load, localTools, type LocalTool } from './tools.ts';

/** generate_integration stays with the remote server: here generate_code and write_code do more, and two would confuse. */
const docs = allDocs.filter(({ name }) => name !== 'generate_integration');

const INSTRUCTIONS = `Bridrail builds the payment page (checkout) of this project while the person talks. They say what they want, in Arabic or English; you change the design, show a preview, and write tested code. They write no code.

The way: start_design (then ask its questions) → update_design, set_theme, edit_layout, set_words, add_data_view → preview_design after each visible change → generate_code to see what would be written → write_code → run_checks. The preferences are kept in bridrail.design.json, so go on from there next time: get_design.

- Speak the person's language, in short sentences, without JSON or names of tools. Show, then ask.
- Never ask for, send or write a key, token, password or card number, not even a test key. A call that has one is refused. The person enters keys in .env themselves; you only name the variables.
- A file that a person changed is not replaced without their word. Copies of replaced files are in .bridrail/backup.
- Amounts are whole minor units: 15000 is SAR 150.00 and KWD 15.000.
- Keep the money rules of the generated code when you change it: the amount comes from the order; after an answer that was lost (ambiguous_outcome) nobody pays again and no other provider is tried; "paid" and "to ship" are one write; webhooks are checked on the raw bytes; each refund is written down before it is sent.
- No tool contacts a payment provider or moves money. The provider connectors are Experimental: tested against prepared answers, not in a provider's sandbox. Say so, and say what is left to do before selling.
- For questions about the SDK: search_docs, get_provider, explain_error, simulate_payment.`;

const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const listed = [
  ...localTools.map(({ name, title, description, inputSchema, outputSchema, hints }) => ({ name, title, description, inputSchema, outputSchema, annotations: { title, ...hints } })),
  ...docs.map(({ name, title, description, inputSchema, outputSchema }) => ({ name, title, description: description.replace('generate_integration', 'generate_code'), inputSchema, outputSchema, annotations: { title, ...readOnly } })),
];

/** The address of a picture often has a long random part. It is looked at for the shapes of keys only, by the design's own check. */
function withoutAddresses(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutAddresses);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, name === 'src' && typeof item === 'string' && /^(?:https:\/\/[\w.-]+)?\/[\w./%-]*$/.test(item) && !/(?:sk|pk|rk|key|tok)_/i.test(item) ? '/picture' : withoutAddresses(item)]));
}

export async function callLocal(open: () => Project, name: string, given: unknown): Promise<CallToolResult> {
  try {
    const tool: LocalTool = admit(localTools, name, given, withoutAddresses(given));
    const { image, ...result } = await tool.run((given ?? {}) as object, open());
    const structuredContent = JSON.parse(JSON.stringify(result)) as Record<string, unknown>;
    return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }, ...(image ? [{ type: 'image' as const, data: image.toString('base64'), mimeType: 'image/png' }] : [])], structuredContent };
  } catch (error) {
    // An unexpected error may quote a file, so only its kind is told.
    const problem = error instanceof Problem ? error : new Problem('internal_error', `The server could not do this (${error instanceof Error ? (error as NodeJS.ErrnoException).code ?? error.name : 'unknown'}).`, 'Try again with simpler arguments. If it happens again, tell the person which tool it was.');
    return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: problem }) }] };
  }
}

const DESIGN = [
  { uri: 'bridrail://design', name: 'design', title: 'The design of this project', description: 'bridrail.design.json with everything filled in.', mimeType: 'application/json' },
  { uri: 'bridrail://design/start', name: 'design/start', title: 'A design to begin with', description: 'Every field with its usual value, and the columns for pages of orders.', mimeType: 'application/json' },
];

/** `root` is opened with each call, so that a missing directory is an answer and not a server that will not start. */
export function createLocalServer(data: Data, root: string): Server {
  const open = () => new Project(root);
  const answer = <T>(work: () => T): T => {
    try { return work(); } catch (error) {
      if (error instanceof Problem) throw new ProtocolError(ProtocolErrorCode.InvalidParams, `${error.message} ${error.nextStep}`, { code: error.code });
      throw new ProtocolError(ProtocolErrorCode.InternalError, 'The server made a mistake');
    }
  };
  const server = new Server({ name: 'bridrail', title: 'Bridrail', version: SERVER_VERSION, websiteUrl: SITE }, { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: INSTRUCTIONS });
  server.setRequestHandler('tools/list', () => ({ tools: listed }) as never);
  server.setRequestHandler('tools/call', ({ params }) => (docs.some(({ name }) => name === params.name) ? callTool(data, params.name, params.arguments) : callLocal(open, params.name, params.arguments)));
  server.setRequestHandler('resources/list', () => ({ resources: [...DESIGN, ...listResources(data)] }));
  server.setRequestHandler('resources/templates/list', () => ({ resourceTemplates }));
  server.setRequestHandler('resources/read', ({ params: { uri } }) => answer(() => {
    refuseSecrets(uri, 'the address');
    const json = (value: unknown) => ({ contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(value, null, 2) }] });
    if (uri === 'bridrail://design') return json(load(open()) ?? { missing: 'This project has no design yet. Call start_design.' });
    if (uri === 'bridrail://design/start') return json({ design: start(), columns: DATA_COLUMNS });
    return readResource(data, uri);
  }));
  server.setRequestHandler('prompts/list', () => ({ prompts: listedLocalPrompts }));
  server.setRequestHandler('prompts/get', ({ params }) => answer(() => { refuseSecrets(params.name, 'the name'); refuseSecrets(params.arguments, 'arguments'); return localPrompt(params.name, params.arguments ?? {}); }));
  return server;
}
