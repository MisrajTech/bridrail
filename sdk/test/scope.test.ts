// What this library is: a layer over the merchant's own provider accounts. It has to stay small, keep nothing, and need
// nothing beside it. These tests fail when a change turns it into something else.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');
/** Every file that is loaded with this one, and everything they take from outside. `import()` is only run when needed. */
function graph(entry: string, seen = new Set<string>(), outside = new Set<string>()): { files: string[]; outside: string[] } {
  if (!seen.has(entry)) {
    seen.add(entry);
    for (const [, types, from] of read(entry).matchAll(/^(?:import|export)\s+(type\s)?(?:[^;'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) {
      if (types) continue;
      if (from!.startsWith('.')) graph(relative(root, join(root, dirname(entry), from!)), seen, outside); else outside.add(from!);
    }
  }
  return { files: [...seen].map((path) => path.replace('src/', '')).sort(), outside: [...outside].sort() };
}

describe('the library stays a library', () => {
  it('needs no package, and names no database, queue or cloud', () => {
    const pkg = JSON.parse(read('package.json')) as Record<string, Record<string, string>>;
    assert.deepEqual([pkg['dependencies'], pkg['optionalDependencies'], pkg['peerDependencies']], [undefined, undefined, undefined]);
    assert.deepEqual(Object.keys(pkg['exports']!).filter((name) => /postgres|redis|sql|queue|worker/i.test(name)), []);
    const all = readdirSync(join(root, 'src'), { recursive: true }).map(String).filter((name) => name.endsWith('.ts'));
    const outside = new Set(all.flatMap((name) => graph(`src/${name}`).outside));
    assert.deepEqual([...outside].filter((name) => !name.startsWith('node:') && !name.includes('${')), [], 'nothing but Node itself');
  });
  it('loads neither files, engine nor gateway for an application that takes payments', () => {
    const { files, outside } = graph('src/index.ts');
    assert.deepEqual(outside.filter((name) => !['node:crypto', 'node:util', 'node:buffer'].includes(name)), []);
    assert.deepEqual(files.filter((name) => /^(engine|state|mcp|contract|policy|cli)\.ts$|gateway/.test(name)), []);
    assert.ok(files.length <= 20, `${files.length} files`);
  });
  it('keeps nothing and starts nothing unless asked to', () => {
    // A payment from beginning to end, in an empty folder, in a process that has to end by itself.
    const folder = mkdtempSync(join(tmpdir(), 'fr-scope-'));
    const code = `import { Payments } from ${JSON.stringify(join(root, 'src/index.ts'))};
      const fetch = async () => Response.json({ id: 'chg_1', status: 'INITIATED', amount: 1, currency: 'SAR', transaction: { url: 'https://pay.example/1' }, reference: {} });
      const payments = new Payments({ provider: 'tap', credentials: { secretKey: 'sk_test_x' }, fetch });
      const payment = await payments.create({ amount: 100, currency: 'SAR', reference: 'r', returnUrl: 'https://shop.example', idempotencyKey: 'k', customer: { firstName: 'N', phone: '+966501234567' } });
      console.log(payment.id);`;
    assert.equal(execFileSync(process.execPath, ['--input-type=module', '--no-warnings', '-e', code], { cwd: folder, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env['PATH'], HOME: folder } }).trim(), 'tap:chg_1');
    assert.deepEqual(readdirSync(folder), []);
  });
});
