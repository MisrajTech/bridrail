// Writes src/registry.ts: what the packed SDK says about each provider, as data, so that the builder needs no dependency.
//   node scripts/registry.ts           writes the file
//   node scripts/registry.ts --check   fails when the file is older than the SDK
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Payments } from 'bridrail-fintech';
import { Engine, OBSERVER } from 'bridrail-fintech/agent';

interface Entry {
  id: string;
  name: string;
  implementation: string;
  countries: string[];
  currencies: string[];
  paymentMethods: string[];
  operations: string[];
  requires?: string[];
  checkout?: string;
  needsCapture?: boolean;
  authorize?: boolean;
  partialRefund?: boolean;
  webhook?: { registration: string };
  credentials?: { name: string; description: string; required: boolean; secret: boolean; values?: string[] }[];
}

const require = createRequire(import.meta.url);
const { providers } = require('bridrail-fintech/registry.json') as { providers: Entry[] };
const { version } = require('bridrail-fintech/package.json') as { version: string };

/** Good for nothing. They only let the SDK describe a provider; nobody is contacted. */
const placeholder = (id: string, { name, values }: { name: string; values?: string[] }): string => {
  if (values) return values[0]!;
  if (name === 'subdomain') return 'example1';
  if (name === 'integrationIds') return '1234567, card';
  if (id === 'alrajhi' && name === 'resourceKey') return 'placeholder'.padEnd(32, '0');
  const kind = /^public|^publishable/.test(name) ? 'pk' : 'sk';
  return id === 'checkout' ? `${kind}_test_00000000-0000-0000-0000-000000000000` : `${kind}_test_placeholder`;
};

const engine = new Engine({ payments: new Payments({ provider: 'mock' }) });
const out = [];
for (const entry of providers) {
  const { id, name, countries, currencies, paymentMethods, operations } = entry;
  if (entry.implementation !== 'implemented') {
    out.push({ id, name, planned: true, countries, currencies: [], methods: [], operations: [], requires: [], credentials: [] });
    continue;
  }
  const fields = entry.credentials ?? [];
  const credentials = Object.fromEntries(fields.map((field) => [field.name, placeholder(id, field)]));
  const client = new Payments({ providers: { [id]: { credentials } } });
  const described = await client.describe(id);
  const variables = (await engine.call('describe_provider', { provider: id }, OBSERVER)) as {
    credentials: { name: string; variable: string }[];
  };
  out.push({
    id, name, countries, currencies, methods: paymentMethods, operations,
    /** Methods whose page can be opened directly. */
    direct: [...(described.capabilities.offersOnly ?? [])],
    requires: entry.requires ?? [],
    checkout: entry.checkout,
    needsCapture: entry.needsCapture === true,
    authorize: entry.authorize === true,
    partialRefund: entry.partialRefund === true,
    webhook: entry.webhook?.registration,
    ...(described.cardFields ? { fields: described.cardFields.how } : {}),
    credentials: fields.map((field) => ({
      name: variables.credentials.find((one) => one.name === field.name)!.variable,
      about: field.description, required: field.required, secret: field.secret, ...(field.values ? { values: field.values } : {}),
    })),
  });
}

const text = `// Written by scripts/registry.ts from bridrail-fintech ${version}. Do not edit: run the script again.
export interface Credential { name: string; about: string; required: boolean; secret: boolean; values?: string[] }
export interface Provider {
  id: string; name: string; planned?: boolean; countries: string[]; currencies: string[]; methods: string[]; operations: string[];
  /** Methods whose page the provider can open directly. Others are shown on its own page. */
  direct?: string[];
  /** Fields of a payment it insists on. \`a|b\` means either one. */
  requires: string[];
  checkout?: string; needsCapture?: boolean; authorize?: boolean; partialRefund?: boolean;
  /** Whether the webhook address travels with each payment or is entered in the provider's dashboard. */
  webhook?: string;
  /** The provider's own card fields can stand in the page. */
  fields?: 'token' | 'widget';
  credentials: Credential[];
}
export const SDK_VERSION = '${version}';
export const PROVIDERS: Provider[] = [
${out.map((provider) => `  ${JSON.stringify(provider)},`).join('\n')}
];
`;

// The sentences of the checkout, which a design can replace one by one. They are not among the package's exports.
const dist = join(dirname(require.resolve('bridrail-fintech-checkout/package.json')), 'dist');
const { speak } = await import(pathToFileURL(join(dist, 'messages.js')).href);
const { templateWords } = await import(pathToFileURL(join(dist, 'words.js')).href);
const source = readFileSync(join(dist, 'messages.js'), 'utf8');
const keys = [...source.slice(source.indexOf('const en = {'), source.indexOf('const ar = {')).matchAll(/(?:^|[{,]\s*)(\w+): ['"]/gm)].map(([, key]) => key!);
const sentences = Object.fromEntries((['en', 'ar'] as const).map((lang) => {
  const { say } = speak(lang) as { say: (key: string) => string };
  return [lang, { ...Object.fromEntries([...new Set(keys)].map((key) => [key, say(key)])), ...templateWords[lang] }];
}));
const words = `// Written by scripts/registry.ts from bridrail-fintech-checkout ${version}. Do not edit: run the script again.
/** What the checkout says, by key. \`messages\` in a design replaces any of these. */
export const SENTENCES: Record<'en' | 'ar', Record<string, string>> = ${JSON.stringify(sentences, null, 2)};
`;
const written: [URL, string][] = [
  [new URL('../src/registry.ts', import.meta.url), text],
  [new URL('../src/sentences.ts', import.meta.url), words],
];
for (const [file, content] of written) {
  const name = file.pathname.split('/').at(-1);
  if (!process.argv.includes('--check')) {
    writeFileSync(file, content);
    console.log(`src/${name}: ${(content.length / 1024).toFixed(1)} KB, from ${version}`);
  } else if (readFileSync(file, 'utf8') !== content) {
    console.error(`src/${name} is not what the SDK says. Run: node scripts/registry.ts`);
    process.exitCode = 1;
  }
}
