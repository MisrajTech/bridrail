// Runs when the package is built, with a filesystem. The server itself only reads what this returns.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { PaymentError, Payments, type PaymentErrorCode } from 'bridrail-fintech';
import { Engine, errorStatus, OBSERVER } from 'bridrail-fintech/agent';
import { pageUrl, type Credential, type Data, type ErrorInfo, type Lang, type Page, type Provider, type Release, type Section, type Status } from './data.ts';
import { buildIndex } from './search.ts';

/** The packages are on npm since 0.2.0. */
const ON_NPM: boolean = true;

const require = createRequire(import.meta.url);
const sdkFile = (name: string): string => readFileSync(join(require.resolve('bridrail-fintech/package.json'), '..', name), 'utf8');

export async function buildData({ contentDir, now = new Date() }: { contentDir: string; now?: Date }): Promise<Data> {
  const skipped: string[] = [];
  const pages = (['docs', 'guides'] as const).flatMap((section) => (['en', 'ar'] as const).flatMap((lang) => readPages(contentDir, section, lang, skipped)));
  return {
    sdkVersion: (JSON.parse(sdkFile('package.json')) as { version: string }).version,
    builtAt: now.toISOString(),
    pages,
    skipped,
    index: { en: buildIndex(pages, 'en'), ar: buildIndex(pages, 'ar') },
    providers: await readProviders(),
    errors: (Object.keys(errorStatus) as PaymentErrorCode[]).map(describeError),
    releases: readReleases(sdkFile('CHANGELOG.md')),
    schemas: { operations: JSON.parse(sdkFile('schemas.json')), policy: JSON.parse(sdkFile('policy.schema.json')), openapi: JSON.parse(sdkFile('openapi.json')) },
  };
}

function readPages(contentDir: string, section: Section, lang: Lang, skipped: string[]): Page[] {
  const directory = join(contentDir, section, lang);
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => name.endsWith('.mdx')).sort().flatMap((name) => {
    const page = parsePage(readFileSync(join(directory, name), 'utf8'), { section, lang, slug: name.slice(0, -4) });
    if (!page) skipped.push(join(section, lang, name));
    return page ? [page] : [];
  });
}

export function parsePage(source: string, place: Pick<Page, 'section' | 'lang' | 'slug'>): Page | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(source.replace(/^\ufeff/, ''));
  if (!match) return undefined;
  const header: Record<string, string> = {};
  for (const line of match[1]!.split(/\r?\n/)) {
    const [, name, value] = /^(\w+):\s*(.*)$/.exec(line) ?? [];
    if (name) header[name] = value!.replace(/\s+#\s.*$/, '').trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  const { title, description = '', status = '', updated = '', sources = '' } = header;
  if (!title) return undefined;
  return {
    ...place, title: withoutTags(title), description: withoutTags(description), status, updated,
    sources: sources.replace(/^\[|\]$/g, '').split(',').map((path) => path.trim()).filter(Boolean),
    body: toMarkdown(match[2]!, place.lang),
  };
}

const withoutTags = (text: string): string => text.replace(/<\/?bdi[^>]*>/g, '');

/** The site's three components in plain Markdown, and links that work outside the site. Code stays as it is. */
export function toMarkdown(body: string, lang: Lang): string {
  const words = lang === 'ar' ? { Note: 'ملاحظة', Warning: 'تحذير' } : { Note: 'Note', Warning: 'Warning' };
  return body.split(/^(```[\s\S]*?^```[^\S\n]*$)/m).map((part, position) => (position % 2 === 1 ? part : part
    .replace(/<(Note|Warning)[^>]*>([\s\S]*?)<\/\1>/g, (_, kind: 'Note' | 'Warning', text: string) => `> **${words[kind]}:** ${text.trim().replace(/\n/g, '\n> ')}`)
    .replace(/<Status\s+value="([^"]+)"\s*\/>/g, '($1)')
    .replace(/<\/?(?:bdi|span)[^>]*>/g, '')
    .replace(/\]\(\/(docs|guides)\/([a-z0-9-]+)(#[^)]*)?\)/g, (_, section: Section, slug: string, anchor = '') => `](${pageUrl({ lang, section, slug })}${anchor as string})`)
  )).join('').trim();
}

interface RegistryEntry extends Omit<Provider, 'status' | 'credentials' | 'documentation'> {
  implementation: string;
  verification: { sandbox: unknown; production: unknown };
  documentation: string | null;
}

/** Nothing is called Available before somebody has proof from a provider. The registry holds the proof. */
const statusOf = ({ implementation, verification }: RegistryEntry): Status => (implementation !== 'implemented' ? 'Planned' : verification.production ? 'Available' : 'Experimental');

async function readProviders(): Promise<Provider[]> {
  const { providers } = JSON.parse(sdkFile('registry/providers.json')) as { providers: RegistryEntry[] };
  // The engine knows the environment variable of each credential. The mock provider contacts nobody.
  const engine = new Engine({ payments: new Payments({ provider: 'mock' }) });
  return Promise.all(providers.map(async (entry) => {
    const status = statusOf(entry);
    const credentials: Credential[] = [];
    if (status !== 'Planned') {
      const described = await engine.call('describe_provider', { provider: entry.id }, OBSERVER) as { credentials: { name: string; variable: string }[] };
      for (const field of (entry as unknown as { credentials: Omit<Credential, 'variable'>[] }).credentials) {
        credentials.push({ ...field, variable: described.credentials.find(({ name }) => name === field.name)!.variable });
      }
    }
    const { id, name, countries, currencies, paymentMethods, operations, checkout, authorize, needsCapture, partialCapture, partialRefund, saveCard, idempotent, webhook, requires = [], limitations, documentation, sandbox } = entry;
    return {
      id, name, status, countries, currencies, paymentMethods, operations, requires, credentials, limitations,
      ...(status === 'Planned' ? {} : { checkout, authorize, needsCapture, partialCapture, partialRefund, saveCard, idempotent, webhook }),
      ...(documentation ? { documentation } : {}), ...(sandbox ? { sandbox } : {}),
    };
  }));
}

function describeError(code: PaymentErrorCode): ErrorInfo {
  const { outcome, retryable, nextStep } = new PaymentError(code, code);
  return { code, httpStatus: errorStatus[code], outcome, retryable, nextStep };
}

function readReleases(changelog: string): Release[] {
  return changelog.split(/^## /m).slice(1).map((part) => {
    const [head = '', ...lines] = part.split('\n');
    const [, version = head.trim(), note = ''] = /^\[?([^\s\]]+)\]?\s*(?:[-(]\s*(.*?)\)?)?\s*$/.exec(head) ?? [];
    return { version, note, released: ON_NPM && !/unreleased/i.test(head), body: lines.join('\n').trim() };
  });
}
