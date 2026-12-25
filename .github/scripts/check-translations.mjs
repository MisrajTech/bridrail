#!/usr/bin/env node
/**
 * Finds out whether the Arabic README is behind the English one. Its first line names the SHA-256 of the English
 * text it was made from:
 *
 *   <!-- translation of README.md sha256:… -->
 *
 *   node .github/scripts/check-translations.mjs                        check
 *   node .github/scripts/check-translations.mjs --update README.ar.md  record that it is up to date
 *
 * A file that is behind, a missing hash, and code that differs from English are errors.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const rootAt = args.indexOf('--root')
const root = path.resolve(rootAt >= 0 ? args.splice(rootAt, 2)[1] : path.join(import.meta.dirname, '../..'))
const SOURCE = 'README.md', FILE = 'README.ar.md'
const MARKER = /^<!-- translation of README\.md sha256:([0-9a-f]{64}) -->\n/

const read = (file) => readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n')
const blocks = (text) => [...text.matchAll(/^```[^\n]*\n[\s\S]*?^```$/gm)].map(([block]) => block)
const source = read(SOURCE)
const now = createHash('sha256').update(source).digest('hex')

if (args[0] === '--update') {
  if (args.length !== 2 || args[1] !== FILE) { console.error(`Name the file that you brought up to date: ${FILE}`); process.exit(1) }
  writeFileSync(path.join(root, FILE), `<!-- translation of README.md sha256:${now} -->\n${read(FILE).replace(MARKER, '')}`)
  console.log(`${FILE}: recorded ${now.slice(0, 12)}`)
  process.exit(0)
}

const problem = () => {
  if (!existsSync(path.join(root, FILE))) return 'does not exist'
  const text = read(FILE), made = MARKER.exec(text)?.[1]
  if (!made) return 'the first line does not name the English text it was made from'
  if (made !== now) return `is behind: made from ${made.slice(0, 12)}, ${SOURCE} is now ${now.slice(0, 12)}`
  const own = blocks(text), english = blocks(source)
  if (own.length !== english.length || own.some((block, index) => block !== english[index])) return 'its code is not the code of the English README. Code and commands are not translated'
}
const found = problem()
if (found) console.log(process.env.GITHUB_ACTIONS === 'true' ? `::error file=${FILE}::${found}` : `error   ${FILE}: ${found}`)
else console.log(`ok      ${FILE}`)
process.exitCode = found ? 1 : 0
