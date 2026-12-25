---
name: license-and-provenance
description: Check the licence of every reused component and record its exact revision, files and notices.
---

# License and provenance

## Steps

1. Read the licence file of the component itself. A repository can hold several (LiteLLM's `enterprise/` directory is not MIT).
2. Accept MIT, BSD, ISC and Apache-2.0. Stop and ask a maintainer about anything else. No licence means no reuse.
3. Add the source to `registry/provenance.json` with its commit hash or `npm:<version>`, and a `uses` entry: `adapted` when code or tables were rewritten from it, `consulted` when you only read it.
4. For `adapted`, add the copyright line to `THIRD_PARTY_NOTICES.md` and a comment at the top of the file.
5. Run `npm run sbom`.

## Done when

`npm test` passes: it checks that every connector has provenance at a fixed revision.
