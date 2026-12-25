#!/usr/bin/env node
// Publishes the three packages, in the order they need each other: node scripts/npm-release.mjs [--dry-run]
// The first publish of a name is also what reserves it. It uses the npm login of this computer and never sees a password.
// What it sends is the three files in vendor/.
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
const root = join(import.meta.dirname, '..'), dry = process.argv.includes('--dry-run'), win = process.platform === 'win32';
// The MCP package is put together from several folders first, by its own script.
if (['build', 'pack:local'].some((step) => spawnSync('pnpm', ['--filter', '@bridrail/mcp', step], { cwd: root, stdio: 'inherit', shell: win }).status !== 0)) { console.error('The MCP package could not be built. Run `pnpm install` first.'); process.exit(1); }
const folders = ['sdk', 'sdk/packages/checkout', 'packages/mcp/npm'];
const npm = (args, cwd, read = false) => { const { status, stdout = '', stderr = '' } = spawnSync('npm', args, { cwd: join(root, cwd), stdio: read ? 'pipe' : 'inherit', encoding: 'utf8', shell: win }); return { ok: status === 0, out: `${stdout}${stderr}`.trim() }; };
const packages = folders.map((folder) => ({ folder, ...JSON.parse(readFileSync(join(root, folder, 'package.json'), 'utf8')) }));
const me = npm(['whoami'], '.', true); if (!me.ok && !dry) { console.error('You are not signed in to npm on this computer. Run: npm login   and then this command again.'); process.exit(1); }
if (me.ok) console.log(`Signed in to npm as ${me.out}`);
const todo = [];
for (const p of packages) {
  const seen = npm(['view', p.name, 'versions', 'maintainers', '--json'], '.', true);
  if (/E404/.test(seen.out)) { console.log(`free   ${p.name}: ${p.version} would be its first version`); todo.push(p); continue; }
  if (!seen.ok) { console.error(`${p.name}: npm did not answer.\n${seen.out}`); process.exit(1); }
  if (seen.out.includes(`"${p.version}"`)) console.log(`there  ${p.name} ${p.version} is published already`); else { console.log(`update ${p.name} to ${p.version}`); todo.push(p); }
}
if (!npm(['ci'], 'sdk').ok || !npm(['run', 'build'], 'sdk').ok || !npm(['test'], 'sdk').ok || !npm(['run', 'checkout'], 'sdk').ok) { console.error('The SDK does not pass its own tests here. Nothing was published.'); process.exit(1); }
// The files in vendor/ have to hold what the sources hold now. Compared unpacked, because another version of Node.js may compress in another way.
const fresh = mkdtempSync(join(tmpdir(), 'bridrail-release-')), stale = [];
for (const p of todo) {
  p.file = join(root, 'vendor', `${p.name}-${p.version}.tgz`);
  if (!npm(['pack', '--silent', '--pack-destination', fresh], p.folder).ok) { console.error(`${p.name} could not be packed. Nothing was published.`); process.exit(1); }
  try { if (!gunzipSync(readFileSync(p.file)).equals(gunzipSync(readFileSync(join(fresh, `${p.name}-${p.version}.tgz`))))) stale.push(p.file); } catch { stale.push(p.file); }
}
rmSync(fresh, { recursive: true, force: true });
if (stale.length) { console.error(`Missing, or older than the sources:\n  ${stale.join('\n  ')}\nPack again as sdk/PUBLISHING.md says under "A new version". Nothing was published.`); process.exit(1); }
for (const p of todo) if (!npm(['publish', p.file, '--dry-run', '--access', 'public'], '.').ok) { console.error(`${p.name} is not ready. Nothing was published.`); process.exit(1); }
if (dry || !todo.length) { console.log(dry ? '\nA rehearsal only: nothing was published.' : '\nNothing to do.'); process.exit(0); }
const ask = createInterface({ input: process.stdin, output: process.stdout }), said = await ask.question(`\nPublish ${todo.map((p) => `${p.name}@${p.version}`).join(', ')} for everybody? A version can never be used twice. Type "publish": `); ask.close();
if (said.trim() !== 'publish') { console.log('Nothing was published.'); process.exit(0); }
for (const p of todo) if (!npm(['publish', p.file, '--access', 'public'], '.').ok) { console.error(`${p.name} was not published. What came before it is.`); process.exit(1); }
console.log('\nPublished. Next: node scripts/downloads.mjs, look at it as a stranger, and tag the commit. sdk/PUBLISHING.md has the steps.');
