// The small tools that every part of the generator uses.
import type { Design, Lang, MadeFile, Words } from '../design.ts';
import { TEMPLATES } from '../templates.ts';
import type { Way } from '../ways.ts';

export type Flags = Record<string, boolean>;
export type Names = Record<string, string>;
export interface Context {
  design: Design;
  /** What the design asks for, by the names the templates use in `@if`. */
  flags: Flags;
  /** What stands in for __NAMES__ in the templates. */
  names: Names;
  ways: Way[];
  lang: Lang;
  /** Where the server and the website go: in one project, or in two directories. */
  server: string;
  web: string;
  /** From the project’s root to the checkout’s own files on the server. */
  lib: string;
}

const LINE = /^\s*(?:\/\/|#|--|<!--|\/\*|\{\/\*|%#|\{#)\s*@(if|else|end)\b\s*(.*?)\s*(?:-->|\*\/\}|\*\/|#\})?$/;

function holds(condition: string, flags: Flags): boolean {
  return condition.split('||').some((some) => some.split('&&').every((one) => {
    const name = one.trim();
    const wanted = !name.startsWith('!');
    return (flags[name.replace('!', '')] ?? false) === wanted;
  }));
}

/** A template with its conditions decided and its names filled in. */
export function render(name: string, flags: Flags, names: Names): string {
  const source = TEMPLATES[name];
  if (source === undefined) throw new Error(`There is no template ${name}`);
  const open: boolean[] = [];
  const lines: string[] = [];
  // Prettier writes two comments of a JSX file on one line.
  for (const line of source.replace(/(\{\/\*@\w+[^*]*\*\/\}) (?=\{\/\*@)/g, '$1\n').split('\n')) {
    const [, word, condition = ''] = LINE.exec(line) ?? [];
    if (word === 'if') open.push(holds(condition, flags));
    else if (word === 'else') open.push(!open.pop()!);
    else if (word === 'end') open.pop();
    else if (open.every(Boolean)) lines.push(line);
  }
  if (open.length > 0) throw new Error(`${name}: an @if without its @end`);
  const text = lines.join('\n').replace(/__([A-Z][A-Z_]*[A-Z])__/g, (whole, key: string) => {
    const value = names[key] ?? (['DIR', 'FILE', 'CLASS'].includes(key) ? whole : undefined);
    if (value === undefined) throw new Error(`${name}: nothing stands for ${whole}`);
    return value;
  });
  // Python keeps two empty lines between definitions.
  return name.endsWith('.py') ? `${text.replace(/\n{4,}/g, '\n\n\n').trim()}\n` : tidy(text);
}

/** What the conditions left behind: double empty lines, and empty lines at the start or the end of a block. */
export const tidy = (text: string): string =>
  `${text.replace(/\n{3,}/g, '\n\n').replace(/([{([])\n\n/g, '$1\n').replace(/\n\n(\s*[})\]])/g, '\n$1').trim()}\n`;

const LANGUAGES: Record<string, string> = { ts: 'ts', tsx: 'tsx', js: 'js', jsx: 'jsx', json: 'json', html: 'html', css: 'css', vue: 'vue', svelte: 'svelte', md: 'markdown', php: 'php', py: 'python', go: 'go', rb: 'ruby', java: 'java', sql: 'sql', yml: 'yaml', xml: 'xml', toml: 'toml', mod: 'go', properties: 'properties' };
export const file = (path: string, content: string, en: string, ar: string): MadeFile => ({ path, language: LANGUAGES[path.split('.').at(-1)!] ?? 'text', content: content.endsWith('\n') ? content : `${content}\n`, about: { en, ar } });
export const json = (path: string, value: unknown, en: string, ar: string): MadeFile => file(path, `${tidyJson(value)}\n`, en, ar);

/** JSON as Prettier writes it: a short list stays on one line. */
export function tidyJson(value: unknown, indent = '', width = 120): string {
  if (Array.isArray(value)) {
    const short = `[${value.map((item) => JSON.stringify(item)).join(', ')}]`;
    if (value.every((item) => typeof item !== 'object') && indent.length + short.length < width - 30) return short;
    return `[\n${value.map((item) => `${indent}  ${tidyJson(item, `${indent}  `, width)}`).join(',\n')}\n${indent}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    if (entries.length === 0) return '{}';
    return `{\n${entries.map(([key, item]) => `${indent}  ${JSON.stringify(key)}: ${tidyJson(item, `${indent}  `, width)}`).join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}

/** A value as code, with single quotes, on one line where it fits. */
export function code(value: unknown, indent = '', room = 100): string {
  if (typeof value === 'string') return value.includes("'") && !value.includes('"') ? `"${value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}"` : `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
  if (typeof value !== 'object' || value === null) return String(value);
  const inner = `${indent}  `;
  const key = (name: string) => (/^[a-z_$][\w$]*$/i.test(name) ? name : `'${name}'`);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const line = `[${value.map((item) => code(item, '', Infinity)).join(', ')}]`;
    return !value.some((item) => typeof item === 'object') && line.length <= room - indent.length ? line : `[\n${value.map((item) => `${inner}${code(item, inner, room)},\n`).join('')}${indent}]`;
  }
  const entries = Object.entries(value).filter(([, item]) => item !== undefined);
  if (entries.length === 0) return '{}';
  return `{\n${entries.map(([name, item]) => `${inner}${key(name)}: ${code(item, inner, room - name.length)},\n`).join('')}${indent}}`;
}

/** The TypeScript or the JavaScript file of a template. `path` is written as for TypeScript. */
export function script({ flags, names }: Context, template: string, path: string, en: string, ar: string, forced = false): MadeFile {
  const ts = flags.ts || forced;
  const both = /\.(vue|svelte)$/.test(template);
  const from = ts ? template : both ? `${template}.js` : template.replace(/\.ts(x?)$/, '.js$1');
  return file(ts || both ? path : path.replace(/\.ts(x?)$/, '.js$1'), render(from, { ...flags, ts }, names), en, ar);
}
/** Code that was put together here and not in a template. It is written with types inside ‹ › where JavaScript has none. */
export function typed(source: string, ts: boolean): string {
  return ts ? source.replace(/[‹›]/g, '') : source.replace(/^‹[^›]*›\n/gm, '').replace(/‹[^›]*›/g, '').replace(/(from '|import ')(\.[^']+)\.ts(x?)'/g, "$1$2.js$3'");
}
export const say = (words: Words | undefined, lang: Lang): string => words?.[lang] ?? words?.en ?? words?.ar ?? '';
