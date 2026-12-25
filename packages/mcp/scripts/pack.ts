// Makes the package that people install, in npm/: one bundle without dependencies, the documentation, the browser part for
// previews, and the SDK's packages and clients as files, because the clients for Go, Java, PHP and Ruby are in no registry.
// The same sources give the same bytes, so that a release can be compared with the file in vendor/.
//   node scripts/pack.ts [--tarball <directory>]
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { build, type Plugin } from 'esbuild';
import { PACKAGES } from '../../builder/src/generate.ts';
import type { Data } from '../src/data.ts';
import { SERVER_VERSION } from '../src/server.ts';

const root = resolve(import.meta.dirname, '..');
const repository = resolve(root, '../..');
const out = join(root, 'npm');
const { values } = parseArgs({ options: { tarball: { type: 'string' } } });
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'assets'), { recursive: true });

// The builder has no dependency of its own, so everything is found from here.
const require = createRequire(join(root, 'package.json'));
const own: Plugin = { name: 'own', setup(b) { b.onResolve({ filter: /^bridrail-fintech(?:-checkout)?(?:\/|$)/ }, ({ path }) => { const name = path.split('/')[0]!; const { exports } = JSON.parse(readFileSync(require.resolve(`${name}/package.json`), 'utf8')) as { exports: Record<string, string | { default: string }> }; const to = exports[path === name ? '.' : `.${path.slice(name.length)}`]; return to ? { path: join(dirname(require.resolve(`${name}/package.json`)), typeof to === 'string' ? to : to.default) } : undefined; }); } };
await build({
  entryPoints: { main: join(root, 'src/local/main.ts') }, outdir: join(out, 'dist'), bundle: true, splitting: true, format: 'esm', platform: 'node', target: 'node22', charset: 'utf8', legalComments: 'none', chunkNames: '[name]-[hash]', logLevel: 'warning', plugins: [own],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const main = join(out, 'dist/main.js');
writeFileSync(main, `#!/usr/bin/env node\n${readFileSync(main, 'utf8').replace(/^#!.*\n/gm, '')}`);
chmodSync(main, 0o755);
await build({ entryPoints: [join(root, 'runtime/preview.js')], outfile: join(out, 'assets/preview.js'), bundle: true, minify: true, format: 'iife', platform: 'browser', target: 'es2022', charset: 'utf8', legalComments: 'none', logLevel: 'warning', plugins: [own] });
// The day of the release and not the minute of this build: nothing in the package may depend on when it was packed.
const docs = JSON.parse(readFileSync(join(root, 'data/index.json'), 'utf8')) as Data;
const day = docs.releases.find(({ version }) => version === SERVER_VERSION)?.note ?? '';
if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`sdk/CHANGELOG.md has no entry with a date for ${SERVER_VERSION}`);
writeFileSync(join(out, 'assets/docs.json'), JSON.stringify({ ...docs, builtAt: `${day}T00:00:00.000Z` } satisfies Data));

if (PACKAGES === 'files') {
  const packs = resolve(process.env.BRIDRAIL_PACKS ?? join(repository, 'vendor'));
  mkdirSync(join(out, 'assets/packages'));
  for (const name of ['bridrail-fintech', 'bridrail-fintech-checkout']) cpSync(join(packs, `${name}-${SERVER_VERSION}.tgz`), join(out, `assets/packages/${name}-${SERVER_VERSION}.tgz`));
  const clients: Record<string, string[]> = { go: ['README.md', 'client.go', 'go.mod', 'operations.go', 'webhook.go'], java: ['README.md', 'pom.xml', 'src/main'], php: ['README.md', 'composer.json', 'src'], ruby: ['README.md', 'bridrail.gemspec', 'lib'] };
  for (const [language, paths] of Object.entries(clients)) for (const path of paths) {
    const from = join(repository, 'sdk/clients', language, path);
    if (existsSync(from)) cpSync(from, join(out, 'assets/clients', language, path), { recursive: true, filter: (one) => !/__pycache__|\.pyc$/.test(one) });
  }
}
// Whoever reads the README inside the package has the package, so the warning for the time before npm stays behind.
for (const file of ['README.md', 'README.ar.md']) writeFileSync(join(out, file), readFileSync(join(root, file), 'utf8').replace(/<!-- before-npm -->[\s\S]*?<!-- \/before-npm -->\n\n?/g, ''));
cpSync(join(repository, 'LICENSE'), join(out, 'LICENSE'));
writeFileSync(join(out, 'package.json'), `${JSON.stringify({
  name: 'bridrail-fintech-mcp', version: SERVER_VERSION, mcpName: 'com.brdgpay/bridrail',
  description: 'You talk to your coding agent, and it builds your payment page: design, preview, tested code and pages with your orders, written into your project.',
  keywords: ['mcp', 'mcp-server', 'checkout', 'payments', 'mada', 'apple-pay', 'tabby', 'saudi-arabia', 'gcc', 'cursor', 'codex', 'low-code'],
  license: 'Apache-2.0', author: 'BrdgPay', homepage: 'https://rails.brdgpay.com', repository: { type: 'git', url: 'git+https://github.com/MisrajTech/bridrail.git', directory: 'packages/mcp' }, bugs: { url: 'https://github.com/MisrajTech/bridrail/issues' }, type: 'module', engines: { node: '>=22.13' }, bin: { 'bridrail-mcp': 'dist/main.js' }, files: ['dist', 'assets', 'README.ar.md'],
}, null, 2)}\n`);
const packed = spawnSync('npm', ['pack', '--json', '--pack-destination', resolve(values.tarball ?? out)], { cwd: out, encoding: 'utf8' });
if (packed.status !== 0) { console.error(packed.stderr); process.exit(1); }
const [{ filename, size, unpackedSize, entryCount }] = JSON.parse(packed.stdout) as [{ filename: string; size: number; unpackedSize: number; entryCount: number }];
console.log(`${join(values.tarball ?? out, basename(filename))}: ${(size / 1024).toFixed(0)} KB packed, ${(unpackedSize / 1024 / 1024).toFixed(1)} MB unpacked, ${entryCount} files`);
