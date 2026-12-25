# Good first issues

Four small tasks, ready to be opened as issues. Each one names the file and says how you know that it is done. They were checked on 2026-12-24 against version 0.2.0. A maintainer opens them with the label `good first issue`, and takes a line off this page once its issue exists.

### 1. Try the MCP server in one application

- **File:** `packages/mcp/README.md`, section "Set it up in two minutes". It says that the setups were not tried in the applications themselves.
- **Labels:** `area: mcp`, `help wanted`
- **What to do:** Pick one of Cursor, VS Code, Codex, Gemini CLI, Windsurf or Zed. Follow the section word for word. Ask the agent which providers take KNET.
- **Done when:** The section names the version and the date on which it worked, or is corrected.

### 2. Run the evaluation of one skill

- **File:** `skills/evals/bridrail-webhooks.json`, or another file beside it. All six say `"status": "not_run"`.
- **Labels:** `area: skills`, `help wanted`
- **What to do:** Follow `howToRun`: each task twice, with a fresh agent, with and without the skill.
- **Done when:** `status` and `results` hold what happened, and the transcripts are linked. A bad result counts as much as a good one.

### 3. Add missing terms to the glossary

- **File:** `packages/content/data/glossary.json`. The page `packages/content/docs/ar/glossary.mdx` uses terms that it lacks: candidate (المرشّح), settlement (التسوية), fingerprint (البصمة) and store (المخزن).
- **Labels:** `area: content`, `type: translation`
- **Done when:** The four terms are in the file in the same form as the others, and `pnpm --filter @bridrail/content test` passes.

### 4. Review the Arabic README

- **File:** `README.ar.md`.
- **Labels:** `type: translation`, `needs native review`
- **What to do:** Read it without the English text, and mark every sentence that you would not say. Then compare it with `README.md`. Code, commands and file names stay as they are. You need the language, not the code.
- **Done when:** A native speaker has read the whole file, and `node .github/scripts/check-translations.mjs` passes.
