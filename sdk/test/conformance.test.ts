import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { describe, it } from 'node:test';
import { builtInProviders } from '../src/index.ts';
import { conformanceCases, type ConformanceFixture } from '../src/testing/index.ts';
import { fixtures as builtIn } from './fixtures.ts';

// `new-connector` writes one file per connector here, so nobody has to edit a shared list.
const directory = new URL('./fixtures/', import.meta.url);
const added = existsSync(directory) ? readdirSync(directory).filter((file) => file.endsWith('.ts')) : [];
const fixtures = [...builtIn, ...await Promise.all(added.map(async (file) => ((await import(new URL(file, directory).href)) as { default: ConformanceFixture }).default))];

for (const fixture of fixtures) {
  describe(`${fixture.connector.name} conformance`, () => {
    for (const { name, run } of conformanceCases(fixture)) it(name, run);
  });
}

describe('the connector set', () => {
  it('has a conformance fixture for every built-in connector', () => {
    assert.deepEqual(fixtures.map((fixture) => fixture.connector.id).sort(), [...builtInProviders].sort());
  });
  it('is exactly the files in src/connectors', () => {
    const files = readdirSync(new URL('../src/connectors/', import.meta.url)).map((file) => file.replace('.ts', ''));
    assert.deepEqual(files.sort(), [...builtInProviders].sort());
  });
});
