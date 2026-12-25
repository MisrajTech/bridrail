// Checks every page against the rules in README.md and AGENTS.md.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const sdk = join(root, '../../sdk');
const nav = JSON.parse(readFileSync(join(root, 'data/nav.json'), 'utf8'));
const slugs = { docs: nav.docs.flatMap(({ items }) => items.map(({ slug }) => slug)), guides: nav.guides.map(({ slug }) => slug) };

// Pages of rails.brdgpay.com that a page here may link to, besides the docs and guides.
const TOOLS = new Set(['/changelog', '/studio', '/sandbox', '/api', '/integrations', '/playground', '/components', '/contribute']);

// Without the SDK's source beside it, these paths cannot be checked.
const sourceHere = existsSync(sdk);

const problems = [];
const report = (page, message) => problems.push(`${page}: ${message}`);

const BANNED = {
  en: [/\bseamless/i, /\brevolution/i, /\bunlock/i, /\bsupercharg/i, /\bgame[- ]chang/i, /\bnot just\b[^.\n]*\bbut\b/i],
  ar: [/سلاسة/, /بسلاسة/, /سلسة/, /ثوري/, /ثورة/, /أطلق العنان/, /إطلاق العنان/, /يغير قواعد اللعبة/, /تغيير قواعد اللعبة/, /ليس مجرد/, /ليست مجرد/, /لا يقتصر .{0,40} بل/, /نقلة نوعية/],
};
const FENCE = /^```([^\n]*)\n([\s\S]*?)^```$/gm;
const COMPONENTS = /<(?:Note|Warning)>|<\/(?:Note|Warning)>|<Status value="(?:Available|Experimental|Planned)" \/>/g;

const fences = (text) => [...text.matchAll(FENCE)].map(([whole]) => whole);
/** The text a reader reads: no code, no addresses of links, no components. */
const prose = (body) => body.replace(FENCE, '').replace(/`[^`\n]+`/g, '').replace(/\]\([^)\s]*\)/g, ']').replace(COMPONENTS, '');

function parse(page, text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) { report(page, 'has no frontmatter'); return undefined; }
  const front = {};
  for (const line of match[1].split('\n')) {
    const [, key, value] = /^(\w+): (.+)$/.exec(line) ?? [];
    if (!key) { report(page, `the frontmatter line "${line}" is not "key: value"`); continue; }
    // A plain YAML text may not contain these. The site would fail to read the page.
    if (key !== 'sources' && (/: | #/.test(value) || /^[[{>|*&!%@`"']/.test(value))) report(page, `${key} needs other words: YAML reads "${value}" differently`);
    front[key] = value;
  }
  return { front, body: match[2] };
}

/** The rules for the text of a page. */
function checkText(page, lang, body) {
  const visible = prose(body);
  if (body.includes('\u2014')) report(page, 'has an em dash');
  if (/[®™]/.test(body)) report(page, 'has a trademark sign');
  for (const pattern of BANNED[lang]) if (pattern.test(visible)) report(page, `has words that are not allowed: ${pattern}`);
  if ((body.match(/^```/gm) ?? []).length % 2 !== 0) report(page, 'has a code block that is not closed');
  for (const [, info] of body.matchAll(FENCE)) if (!/^(?:js|ts|tsx|sh|json|python|text|sql|html)(?: file=[\w.-]+ run)?$/.test(info)) report(page, `has a code block marked "${info}"`);

  const codes = new Set([...body.matchAll(/^## `([a-z_]+)`$/gm)].map(([, code]) => code));
  for (const [, target] of body.replace(FENCE, '').matchAll(/\]\(([^)\s]*)\)/g)) {
    if (TOOLS.has(target)) continue;
    const [, to, name] = /^\/(docs|guides)\/([\w-]+)(?:#[\w-]+)?$/.exec(target) ?? [];
    if (to ? !slugs[to].includes(name) : target.startsWith('#') ? !codes.has(target.slice(1)) : !/^(?:https:\/\/|mailto:hello@misraj\.ai$)/.test(target)) report(page, `the link ${target} leads nowhere`);
  }
  if (lang === 'ar' && /[٠-٩]/.test(visible)) report(page, 'has digits that are not Western');
  return visible;
}

function check(kind, lang, slug) {
  const page = `${kind}/${lang}/${slug}.mdx`;
  const path = join(root, page);
  if (!existsSync(path)) { report(page, 'is missing'); return undefined; }
  const text = readFileSync(path, 'utf8');
  const parsed = parse(page, text);
  if (!parsed) return undefined;
  const { front, body } = parsed;

  for (const key of ['title', 'description', 'status', 'sources', 'updated']) if (!front[key]) report(page, `has no ${key}`);
  if ([...(front.description ?? '')].length > 155) report(page, `the description has ${[...front.description].length} characters`);
  if (front.status && !['Available', 'Experimental', 'Planned'].includes(front.status)) report(page, `unknown status "${front.status}"`);
  if (front.updated && !/^\d{4}-\d{2}-\d{2}$/.test(front.updated)) report(page, 'updated is not a date');
  const sources = /^\[(.+)\]$/.exec(front.sources ?? '')?.[1].split(',').map((source) => source.trim()) ?? [];
  if (sources.length === 0) report(page, 'sources is not a list');
  // A page about the tools may also name a file of this repository.
  const found = (source) => (sourceHere && existsSync(join(sdk, source))) || existsSync(join(root, '../..', source));
  for (const source of sources) if (/[[\]]/.test(source) || (sourceHere && !found(source))) report(page, `the source ${source} does not exist`);

  const visible = checkText(page, lang, body);
  if (/^# /m.test(body.replace(FENCE, ''))) report(page, 'has a # heading');
  if (/^\s*(?:## |```)/.test(body)) report(page, 'does not start with a paragraph');
  const head = `${front.title} ${front.description}`;
  if (/[\u2014®™]/.test(head)) report(page, 'has an em dash or a trademark sign in the title or description');
  for (const pattern of BANNED[lang]) if (pattern.test(head)) report(page, `has words that are not allowed: ${pattern}`);
  // Outside code, MDX reads < and { as code of its own.
  const stray = visible.replace(/<\/?bdi>/g, '').match(/[<{}].{0,30}/);
  if (stray) report(page, `MDX cannot read "${stray[0]}" outside code`);

  if (lang === 'ar') {
    const latin = visible.replace(/<bdi>[^<]*<\/bdi>/g, '').match(/[A-Za-z][\w .-]*/);
    if (latin) report(page, `"${latin[0].trim()}" is not inside <bdi>`);
    if (!/[\u0600-\u06FF]/.test(front.title + front.description)) report(page, 'the title and description are not Arabic');
  }
  return { front, body };
}

/** Arabic and English have the same samples and as many headings. */
function compare(page, en, ar) {
  const [ours, theirs] = [fences(en), fences(ar)];
  if (ours.length !== theirs.length) report(page, `has ${theirs.length} code blocks, the English page has ${ours.length}`);
  else ours.forEach((block, index) => { if (block !== theirs[index]) report(page, `code block ${index + 1} differs from the English page`); });
  const headings = (body) => (body.replace(FENCE, '').match(/^## /gm) ?? []).length;
  if (headings(en) !== headings(ar)) report(page, `has ${headings(ar)} headings, the English page has ${headings(en)}`);
}

let pages = 0;
for (const kind of ['docs', 'guides']) {
  for (const slug of slugs[kind]) {
    const en = check(kind, 'en', slug);
    const ar = check(kind, 'ar', slug);
    pages += Number(Boolean(en)) + Number(Boolean(ar));
    if (!en || !ar) continue;
    const page = `${kind}/ar/${slug}.mdx`;
    compare(page, en.body, ar.body);
    for (const key of ['status', 'sources', 'updated']) if (en.front[key] !== ar.front[key]) report(page, `${key} differs from the English page`);
  }
  for (const lang of ['en', 'ar']) {
    for (const name of readdirSync(join(root, kind, lang))) if (!slugs[kind].includes(name.replace(/\.mdx$/, ''))) report(`${kind}/${lang}/${name}`, 'is not in nav.json');
  }
}

for (const problem of problems) console.log(`FAIL ${problem}`);
if (!sourceHere) console.log('SKIPPED: sdk is not here, so the paths in `sources` were not checked');
console.log(`${pages} pages checked, ${problems.length} problems`);
if (problems.length > 0) process.exitCode = 1;
