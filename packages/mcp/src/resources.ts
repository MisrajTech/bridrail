import { configSchema } from './config.ts';
import { pageUrl, type Data } from './data.ts';
import { Problem } from './problem.ts';
import { findPage } from './tools.ts';

interface Listed { uri: string; name: string; title: string; description: string; mimeType: string }

const json: [string, string, string, (data: Data) => unknown][] = [
  ['schemas/operations', 'Operations of the SDK', 'Input and output of all 14 operations and of errors, as the SDK ships them (schemas.json).', (data) => data.schemas.operations],
  ['schemas/policy', 'Agent policy', 'What an agent may do on the gateway, as the SDK ships it (policy.schema.json).', (data) => data.schemas.policy],
  ['schemas/openapi', 'REST gateway', 'The OpenAPI document of the gateway, as the SDK ships it (openapi.json).', (data) => data.schemas.openapi],
  ['schemas/config', 'Configuration file', 'Schema for bridrail.config.json. Written for this server from the type PaymentsOptions; the SDK itself ships none.', () => configSchema],
  ['registry/providers', 'Provider registry', 'Every provider with status, abilities, credentials by name, and limits.', (data) => ({ sdkVersion: data.sdkVersion, providers: data.providers })],
];

export function listResources(data: Data): Listed[] {
  return [
    ...json.map(([path, title, description]) => ({ uri: `bridrail://${path}`, name: path, title, description, mimeType: 'application/json' })),
    ...data.pages.map((page) => ({ uri: `bridrail://${page.section}/${page.lang}/${page.slug}`, name: `${page.section}/${page.lang}/${page.slug}`, title: page.title, description: page.description, mimeType: 'text/markdown' })),
  ];
}

export const resourceTemplates = [
  { uriTemplate: 'bridrail://docs/{lang}/{slug}', name: 'docs', title: 'A documentation page', description: 'lang is en or ar. The slug comes from search_docs.', mimeType: 'text/markdown' },
  { uriTemplate: 'bridrail://guides/{lang}/{slug}', name: 'guides', title: 'A guide', description: 'lang is en or ar. The slug comes from search_docs.', mimeType: 'text/markdown' },
];

export function readResource(data: Data, uri: string) {
  const known = json.find(([path]) => uri === `bridrail://${path}`);
  if (known) return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(known[3](data)) }] };
  const [, section, lang, slug] = /^bridrail:\/\/(docs|guides)\/(en|ar)\/([a-z0-9-]{1,80})$/.exec(uri) ?? [];
  if (!slug) throw new Problem('not_found', 'There is no such resource.', 'Use an address from resources/list.');
  const page = findPage(data, slug, section, lang as 'en' | 'ar');
  return { contents: [{ uri, mimeType: 'text/markdown', text: `# ${page.title}\n\n${page.description}\n\nSource: ${pageUrl(page)} (bridrail-fintech ${data.sdkVersion}, page status: ${page.status || 'not given'})\n\n${page.body}` }] };
}
