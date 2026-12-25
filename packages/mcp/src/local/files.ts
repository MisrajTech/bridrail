// The files that a design needs, compared with what the project has. Nothing a person wrote is ever lost: a changed file is
// kept until they say otherwise, and then there is a copy of it.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { generate, type Design, type Made, type MadeFile } from './builder.ts';
import { findSecret } from '../secrets.ts';
import { hash, type Project } from './project.ts';

/** new: not there yet. update: ours, and nobody changed it. merge: theirs, and only what is missing is added. changed: by hand. */
export type State = 'new' | 'same' | 'update' | 'merge' | 'changed';
export interface Planned { path: string; state: State; about: string; content: string; before?: string }
export interface Plan { files: Planned[]; made: Made; /** Written before, and not part of this design any more. */ leftover: string[] }

const assets = new URL('../assets/', import.meta.url);
/** The SDK's packages, and the client of a language that has it in no registry, as this server brings them. Python's comes from PyPI. */
export function bundled(design: Design): { path: string; content: Uint8Array }[] {
  const out: { path: string; content: Uint8Array }[] = [];
  const add = (from: URL, to: string) => { for (const entry of readdirSync(from, { recursive: true, withFileTypes: true })) if (entry.isFile()) { const full = join(entry.parentPath, entry.name); out.push({ path: `${to}/${full.slice(join(from.pathname).length).replace(/^[\\/]/, '').split('\\').join('/')}`, content: readFileSync(full) }); } };
  const packages = new URL('packages/', assets);
  if (existsSync(packages)) add(packages, 'third_party');
  const language = { go: 'go', laravel: 'php', rails: 'ruby', spring: 'java' }[design.stack.server as 'go'];
  const client = language && new URL(`clients/${language}/`, assets);
  if (client && existsSync(client)) add(client, `third_party/bridrail-${language}`);
  return out;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Their package.json with what ours needs. What they have stays as it is. */
function mergePackage(theirs: string, ours: string): string | undefined {
  try {
    const [own, wanted] = [JSON.parse(theirs), JSON.parse(ours)] as [unknown, unknown];
    if (!isObject(own) || !isObject(wanted)) return undefined;
    const out: Record<string, unknown> = { ...own };
    for (const part of ['scripts', 'dependencies', 'devDependencies']) {
      if (!isObject(wanted[part])) continue;
      const elsewhere = part === 'scripts' ? {} : { ...(own['dependencies'] as object), ...(own['devDependencies'] as object) };
      out[part] = { ...Object.fromEntries(Object.entries(wanted[part]).filter(([name]) => !(name in elsewhere))), ...(isObject(own[part]) ? own[part] : {}) };
    }
    return `${JSON.stringify({ ...(own['type'] ? {} : { type: wanted['type'] }), ...out }, null, 2)}\n`;
  } catch { return undefined; }
}
function mergeLines(theirs: string, ours: string): string {
  const have = new Set(theirs.split(/\r?\n/).map((line) => line.trim()));
  const missing = ours.split('\n').filter((line) => line && !have.has(line));
  return missing.length === 0 ? theirs : `${theirs.replace(/\n*$/, '\n')}${missing.join('\n')}\n`;
}

export function plan(project: Project, design: Design, lang: 'ar' | 'en'): Plan {
  const made = generate(design);
  const written = project.written();
  const compared = made.files.filter(({ path }) => path !== 'bridrail.design.json').map((file): Planned => {
    let { path, content } = file as MadeFile;
    let before = project.read(path);
    // A README of their own stays, and ours goes beside it.
    if (path === 'README.md' && before !== undefined && written[path] === undefined && before !== content) { path = 'BRIDRAIL.md'; before = project.read(path); }
    const base = { path, about: file.about[lang] ?? file.about.en ?? '' };
    if (before === undefined) return { ...base, state: 'new', content };
    if (before === content) return { ...base, state: 'same', content, before };
    if (written[path] === hash(before)) return { ...base, state: 'update', content, before };
    const merged = path.endsWith('package.json') ? mergePackage(before, content) : path === '.gitignore' || path.endsWith('.env.example') ? mergeLines(before, content) : undefined;
    if (merged !== undefined) return { ...base, state: merged === before ? 'same' : 'merge', content: merged, before };
    return { ...base, state: 'changed', content, before };
  });
  const now = new Set(compared.map(({ path }) => path));
  return { files: compared, made, leftover: Object.keys(written).filter((path) => !now.has(path) && !path.startsWith('third_party/') && project.has(path)) };
}

/** Lines that were taken out and put in, with a little of what stands around them. Lines that may hold a secret are left out. */
export function diff(before: string, after: string, most = 60): string {
  const [a, b] = [before.split('\n'), after.split('\n')];
  const clean = (line: string) => (findSecret(line) ? '[left out: it may hold a secret]' : line.slice(0, 240));
  if (a.length * b.length > 4_000_000) return `${a.length} lines become ${b.length} lines.`;
  // The longest common part, from the end.
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  const lines: { mark: ' ' | '-' | '+'; text: string }[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { lines.push({ mark: ' ', text: a[i]! }); i += 1; j += 1; } else if (j >= b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) { lines.push({ mark: '-', text: a[i]! }); i += 1; } else { lines.push({ mark: '+', text: b[j]! }); j += 1; }
  }
  const near = lines.map((_, index) => lines.slice(Math.max(0, index - 2), index + 3).some(({ mark }) => mark !== ' '));
  const out: string[] = [];
  for (const [index, { mark, text }] of lines.entries()) if (near[index]) out.push(`${mark}${clean(text)}`); else if (near[index - 1]) out.push('…');
  return out.length > most ? `${out.slice(0, most).join('\n')}\n… and ${out.length - most} more lines` : out.join('\n');
}
