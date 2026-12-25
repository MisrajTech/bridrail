// Packs templates/ into src/templates.ts, so that the builder also runs in a browser. The templates are ordinary files
// with two additions: a comment `@if name` … `@else` … `@end` on lines of their own, and names like __CURRENCY__.
//   node scripts/templates.ts            formats the templates and writes src/templates.ts
//   node scripts/templates.ts --check    fails when something is not formatted or not packed
// Each TypeScript file is packed twice: as it is, and without its types for projects in JavaScript.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as prettier from 'prettier';
import { blankSourceFile } from 'ts-blank-space';
import ts from 'typescript';

const root = join(import.meta.dirname, '..');
const check = process.argv.includes('--check');
export const STYLE: prettier.Options = { singleQuote: true, printWidth: 120, plugins: ['prettier-plugin-svelte'] };
const FORMATTED = /\.(?:tsx?|vue|svelte|css|html)$/;
const PARSER: Record<string, string> = { ts: 'typescript', tsx: 'typescript', vue: 'vue', svelte: 'svelte', css: 'css', html: 'html', angular: 'angular' };

const files = readdirSync(join(root, 'templates'), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name))
  .sort();
const packed: Record<string, string> = {};
let wrong = 0;
const complain = (text: string) => { console.error(text); wrong += 1; };
const format = (source: string, extension: string) => prettier.format(source, { ...STYLE, parser: PARSER[extension]! });
/** Types gone, and imports of files with their new names. */
const plain = (source: string) => blankSourceFile(ts.createSourceFile('template.tsx', source, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TSX)).replace(/(from '|import\('|import ')((?:\.|__LIB__)[^']+)\.ts(x?)'/g, "$1$2.js$3'");

for (const file of files) {
  const name = relative(join(root, 'templates'), file);
  const extension = name.split('.').at(-1)!;
  let source = readFileSync(file, 'utf8');
  if (FORMATTED.test(name)) {
    let formatted: string;
    try { formatted = await format(source, name.startsWith('angular/') && extension === 'html' ? 'angular' : extension); } catch (error) { complain(`${name}: ${(error as Error).message}`); continue; }
    if (formatted !== source) { if (check) complain(`${name} is not formatted`); else writeFileSync(file, formatted); source = formatted; }
  }
  packed[name] = source;
  try {
    if (/\.tsx?$/.test(name)) packed[name.replace(/\.ts(x?)$/, '.js$1')] = await format(plain(source), 'ts');
    if (/\.(?:vue|svelte)$/.test(name)) packed[`${name}.js`] = await format(source.replace(/(\{#snippet [^}]*)/g, (snippet) => snippet.replace(/: [A-Z]\w*/g, '')).replace(/(<script[^>]*?) lang="ts"([^>]*>)([\s\S]*?)(<\/script>)/g, (_, open: string, rest: string, code: string, close: string) => `${open}${rest}${plain(code)}${close}`), extension);
    // Next.js builds a site without its keys, so there the client and the route are made when they are first needed.
    for (const [ending, language] of [['.ts', 'ts'], ['.js', 'ts']] as const) {
      const type = { 'node/payments': 'Payments', 'node/checkout': 'CheckoutHandler' }[name.replace(/\.ts$/, '')];
      if (!type) continue;
      const typed = ending === '.ts';
      const from = packed[name.replace(/\.ts$/, ending)]!;
      const lazy = from
        .replace(/export const (\w+) = ([\s\S]*)\);\n$/, (_, name: string, made: string) => `let made${typed ? `: ${type} | undefined` : ''};\n/** Made when it is first needed, so that the site can be built without any keys. */\nexport const ${name} = ()${typed ? `: ${type}` : ''} => (made ??= ${made}));\n`)
        .replace("import { checkoutRoute } from 'bridrail-fintech-checkout/server';", typed ? "import { checkoutRoute, type CheckoutHandler } from 'bridrail-fintech-checkout/server';" : '$&')
        .replace('checkoutRoute(payments,', 'checkoutRoute(payments(),');
      packed[name.replace('node/', 'next-server/').replace(/\.ts$/, ending)] = await format(lazy, language);
    }
  } catch (error) { complain(`${name}, without types: ${(error as Error).message}`); }
}
const text = `// Written by scripts/templates.ts from templates/. Do not edit: change a template and run the script again.\nexport const TEMPLATES: Record<string, string> = ${JSON.stringify(packed, null, 1)};\n`;
const out = join(root, 'src/templates.ts');
if (check) { if (readFileSync(out, 'utf8') !== text) complain('src/templates.ts is older than templates/. Run: node scripts/templates.ts'); }
else { writeFileSync(out, text); console.log(`src/templates.ts: ${files.length} templates, ${(text.length / 1024).toFixed(0)} KB`); }
if (wrong > 0) process.exit(1);
