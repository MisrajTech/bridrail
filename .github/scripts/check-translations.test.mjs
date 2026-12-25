// node --test .github/scripts/check-translations.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, beforeEach, test } from 'node:test'

const script = path.join(import.meta.dirname, 'check-translations.mjs')
const root = mkdtempSync(path.join(tmpdir(), 'bridrail-translations-'))
after(() => rmSync(root, { recursive: true, force: true }))
const ARABIC = 'README.ar.md'
const write = (file, text) => writeFileSync(path.join(root, file), text)
const { GITHUB_ACTIONS, ...env } = process.env
const run = (...args) => { const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args, '--root', root], { encoding: 'utf8', env }); return { status, out: stdout + stderr } }
const code = '```sh\nnpm install\n```\n'

beforeEach(() => {
  write('README.md', `# English\n\n${code}\n\`\`\`text\nok\n\`\`\`\n`)
  write(ARABIC, `# عربي\n\n${code}\n\`\`\`text\nok\n\`\`\`\n`)
  assert.equal(run('--update', ARABIC).status, 0)
})

test('passes when the Arabic was made from this English text', () => {
  const { status, out } = run()
  assert.equal(status, 0, out)
  assert.match(out, /ok\s+README\.ar\.md/)
})
test('fails when the Arabic is behind, until it is recorded again', () => {
  write('README.md', `# English, changed\n\n${code}\n\`\`\`text\nok\n\`\`\`\n`)
  const { status, out } = run()
  assert.equal(status, 1)
  assert.match(out, /error\s+README\.ar\.md: is behind/)
  assert.equal(run('--update', ARABIC).status, 0)
  assert.equal(run().status, 0)
})
test('fails when the Arabic names no source, or is not there', () => {
  write(ARABIC, '# عربي\n')
  const { status, out } = run()
  assert.equal(status, 1)
  assert.match(out, /README\.ar\.md: the first line does not name/)
  rmSync(path.join(root, ARABIC))
  assert.match(run().out, /does not exist/)
})
test('fails when code was translated or left out', () => {
  const text = readFileSync(path.join(root, ARABIC), 'utf8')
  write(ARABIC, text.replace('npm install', 'npm installer'))
  assert.equal(run().status, 1)
  write(ARABIC, text.replace(code, ''))
  assert.equal(run().status, 1)
})
test('does not mind Windows line ends', () => {
  write('README.md', readFileSync(path.join(root, 'README.md'), 'utf8').replaceAll('\n', '\r\n'))
  assert.equal(run().status, 0)
})
