// Shops install one folder, so each carries its own copy of the Bridrail client and of the shared money rules.
//   node testing/sync.mjs           writes the copies
//   node testing/sync.mjs --check   fails when a copy is not the original any more
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const php = here('../sdk/clients/php/src');
const python = here('../sdk/clients/python/src/bridrail');
const rules = here('shared/php/src');
const licence = here('../sdk/LICENSE');
const notFor = (path) => /__pycache__|Laravel|fastapi\.py|\.pyc$/.test(path);
const copies = [
  [php, 'woocommerce/bridrail-for-woocommerce/lib/client'], [rules, 'woocommerce/bridrail-for-woocommerce/lib/shop'], [licence, 'woocommerce/bridrail-for-woocommerce/lib/LICENSE-Apache-2.0.txt'],
  [php, 'opencart/bridrail/system/library/client'], [rules, 'opencart/bridrail/system/library/shop'], [licence, 'opencart/bridrail/system/library/LICENSE-Apache-2.0.txt'],
  [python, 'odoo/payment_bridrail/lib/bridrail'], [licence, 'odoo/payment_bridrail/lib/LICENSE-Apache-2.0.txt'],
  [python, 'erpnext/bridrail_payments/lib/bridrail'], [licence, 'erpnext/bridrail_payments/lib/LICENSE-Apache-2.0.txt'],
];
const files = (root) => (statSync(root).isFile() ? [''] : readdirSync(root, { recursive: true }).map(String).filter((path) => !notFor(path) && statSync(join(root, path)).isFile()).sort());

const check = process.argv.includes('--check');
const stale = [];
for (const [from, to] of copies) {
  const target = here(to);
  if (check) {
    const [ours, theirs] = [files(from), existsSync(target) ? files(target) : []];
    if (ours.join() !== theirs.join() || ours.some((path) => !readFileSync(join(from, path)).equals(readFileSync(join(target, path))))) stale.push(to);
  } else {
    rmSync(target, { recursive: true, force: true });
    cpSync(from, target, { recursive: true, filter: (path) => !notFor(path) });
  }
}
if (stale.length) { console.error(`Out of date, run node testing/sync.mjs:\n  ${stale.join('\n  ')}`); process.exit(1); }
console.log(check ? `ok: ${copies.length} copies are the originals` : `wrote ${copies.length} copies`);
