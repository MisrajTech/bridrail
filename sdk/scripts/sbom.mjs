// Writes sbom.cdx.json (CycloneDX 1.6): the package, its runtime dependencies (none) and the code adapted from others.
import { readFileSync, writeFileSync } from 'node:fs';
const root = new URL('../', import.meta.url);
const json = (path) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const pkg = json('package.json');
const { sources, uses } = json('registry/provenance.json');
const adapted = sources.filter((s) => uses.some((u) => u.source === s.id && u.kind === 'adapted'));
if (Object.keys(pkg.dependencies ?? {}).length > 0) throw new Error('Runtime dependencies were added: list them here');
writeFileSync(new URL('sbom.cdx.json', root), `${JSON.stringify({
  bomFormat: 'CycloneDX', specVersion: '1.6', version: 1,
  metadata: { component: { type: 'library', 'bom-ref': `pkg:npm/${pkg.name}@${pkg.version}`, name: pkg.name, version: pkg.version, purl: `pkg:npm/${pkg.name}@${pkg.version}`, licenses: [{ license: { id: pkg.license } }] } },
  components: adapted.map((s) => ({
    type: 'library', 'bom-ref': s.id, name: s.name, version: s.revision, licenses: [{ license: { id: s.license } }], externalReferences: [{ type: 'vcs', url: s.url }],
    description: `Source adapted into: ${uses.filter((u) => u.source === s.id && u.kind === 'adapted').flatMap((u) => u.files).join(', ')}`,
  })),
  dependencies: [{ ref: `pkg:npm/${pkg.name}@${pkg.version}`, dependsOn: [] }],
}, null, 2)}\n`);
console.log(`wrote sbom.cdx.json: 0 runtime dependencies, ${adapted.length} adapted sources`);
