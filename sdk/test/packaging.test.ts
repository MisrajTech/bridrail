import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { builtInProviders } from '../src/index.ts';
import { connectorLoaders } from '../src/registry.ts';
import { operationsOf } from '../src/client.ts';
import { scaffoldConnector } from '../src/scaffold.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('adding a connector', () => {
  it('takes two new files and no edits, and passes the whole suite as scaffolded', (t) => {
    const copy = mkdtempSync(join(tmpdir(), 'bridrail-fintech-'));
    t.after(() => rmSync(copy, { recursive: true, force: true }));
    for (const path of ['src', 'scripts', 'test', 'package.json', 'tsconfig.json']) cpSync(join(root, path), join(copy, path), { recursive: true });
    symlinkSync(join(root, 'node_modules'), join(copy, 'node_modules'));
    const run = (...args: string[]) => execFileSync(process.execPath, args, { cwd: copy, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } });
    run('src/cli.ts', 'new-connector', 'new-bank');
    run('scripts/generate.mjs');
    assert.match(run('--test', '--test-reporter=tap', 'test/conformance.test.ts'), /# Subtest: NewBank conformance[\s\S]*# fail 0/);
    run('node_modules/typescript/bin/tsc', '--noEmit', '-p', '.');
    for (const path of ['src/client.ts', 'src/router.ts', 'src/types.ts', 'src/connectors/tap.ts', 'test/fixtures.ts']) assert.equal(readFileSync(join(copy, path), 'utf8'), read(path), `${path} changed`);
  });
  it('refuses an id that would not work', () => {
    for (const id of ['My Bank', '../x', '1bank', '']) assert.throws(() => scaffoldConnector(id, true));
  });
});

describe('the provider registry', () => {
  const registry = JSON.parse(read('registry/providers.json'));
  const entries = new Map<string, any>(registry.providers.map((provider: any) => [provider.id, provider]));
  it('agrees with the code about every implemented connector', async () => {
    for (const id of builtInProviders.filter((name) => name !== 'mock')) {
      const { default: connector } = await connectorLoaders[id]!();
      const entry = entries.get(id);
      assert.ok(entry, `${id} is missing from the registry`);
      assert.equal(entry.implementation, 'implemented');
      assert.deepEqual(entry.countries, [...connector.capabilities.countries], id);
      assert.deepEqual(entry.currencies, [...connector.capabilities.currencies], id);
      assert.deepEqual(entry.paymentMethods, [...connector.capabilities.paymentMethods], id);
      assert.deepEqual(entry.operations, operationsOf(connector), id);
      assert.deepEqual(entry.credentials.map((field: any) => field.name), connector.credentials.map((field) => field.name), id);
    }
  });
  it('claims nothing for a provider without a connector, and no verification without evidence', () => {
    for (const entry of entries.values()) {
      if (entry.implementation !== 'implemented') assert.ok(!builtInProviders.includes(entry.id) && entry.operations.length === 0, entry.id);
      for (const level of ['sandbox', 'production']) if (entry.verification[level] !== null) assert.match(entry.verification[level]?.evidence ?? '', /^https?:|^docs\//, `${entry.id} claims ${level} verification`);
      if (entry.implementation === 'implemented') assert.ok(entry.documentation?.startsWith('https://'), `${entry.id} has no documentation link`);
    }
  });
  it('names the source of every adapted connector, at a fixed revision', () => {
    const provenance = JSON.parse(read('registry/provenance.json'));
    const sources = new Map(provenance.sources.map((source: any) => [source.id, source]));
    for (const use of provenance.uses) {
      const source: any = sources.get(use.source);
      assert.ok(source, use.source);
      assert.match(source.revision, /^[0-9a-f]{40}$|^npm:\d|^doc:\d{4}-\d\d-\d\d$/);
      assert.ok(source.license);
      for (const path of use.files) read(path);
    }
    for (const id of builtInProviders.filter((name) => name !== 'mock')) assert.ok(provenance.uses.some((use: any) => use.files.includes(`src/connectors/${id}.ts`)), `${id} has no provenance`);
  });
});
