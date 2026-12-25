#!/usr/bin/env node
/**
 * Checks the Markdown that people read on GitHub: the root, .github, docs, skills and the READMEs of the packages.
 *
 *   node .github/scripts/check-markdown.mjs             every relative link, picture and #heading exists
 *   node .github/scripts/check-markdown.mjs --samples   also runs each JavaScript sample marked `run`
 *
 * A sample is written as ```js file=name.mjs run, as in packages/content. If the next block is ```text, that is its
 * output and has to match. Samples need the packages of @bridrail/content (pnpm install). External addresses are
 * not requested.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const root = path.join(import.meta.dirname, '../..')
const walk = (folder, deep = true) => readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
  const name = path.posix.join(folder, entry.name)
  if (entry.isDirectory()) return deep && entry.name !== 'node_modules' ? walk(name) : []
  return entry.name.endsWith('.md') ? [name] : []
})
const files = [...walk('.', false), ...walk('.github'), ...walk('docs'), ...walk('skills'),
  ...readdirSync(path.join(root, 'packages')).map((name) => `packages/${name}/README.md`).filter((file) => existsSync(path.join(root, file)))]
const read = (file) => readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n')
const plain = (text) => text.replace(/^(\s*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1\2\s*$/gm, '').replace(/<!--[\s\S]*?-->/g, '')
const headings = new Map()
/** The names that GitHub gives to headings. */
const anchors = (file) => {
  if (!headings.has(file)) {
    const seen = new Map()
    headings.set(file, new Set([...plain(read(file)).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)].map(([, title]) => {
      const slug = title.replace(/<[^>]+>/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replaceAll(' ', '-')
      const count = seen.get(slug) ?? 0
      seen.set(slug, count + 1)
      return count === 0 ? slug : `${slug}-${count}`
    })))
  }
  return headings.get(file)
}

const problems = []
let links = 0
for (const file of files) {
  const text = plain(read(file)).replace(/`[^`\n]*`/g, '`code`')
  const targets = [...text.matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g), ...text.matchAll(/\s(?:src|srcset|href)="([^"\s]+)"/g), ...text.matchAll(/^\[[^\]]+\]:\s*(\S+)/gm)].map(([, target]) => target)
  for (const target of targets) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue
    links += 1
    const [name, hash] = target.split('#')
    const to = name ? path.posix.normalize(path.posix.join(path.posix.dirname(file), decodeURIComponent(name))) : file
    if (to.startsWith('..')) problems.push(`${file}: ${target} leaves the repository`)
    else if (!existsSync(path.join(root, to))) problems.push(`${file}: ${target} does not exist`)
    else if (hash && to.endsWith('.md') && statSync(path.join(root, to)).isFile() && !anchors(to).has(decodeURIComponent(hash))) problems.push(`${file}: ${target} has no such heading`)
  }
}
for (const problem of problems) console.error(problem)
console.log(`${files.length} files, ${links} relative links, ${problems.length} broken`)
let failed = problems.length

if (process.argv.includes('--samples')) {
  const modules = path.join(root, 'packages/content/node_modules')
  if (!existsSync(path.join(modules, 'bridrail-fintech'))) { console.error('The packages are not installed. Run: pnpm install --filter @bridrail/content'); process.exit(1) }
  const { PATH, HOME, SystemRoot } = process.env
  const env = Object.fromEntries(Object.entries({ PATH, HOME, SystemRoot }).filter(([, value]) => value !== undefined))
  const samples = []
  for (const file of files) {
    const blocks = [...read(file).matchAll(/^```([^\n]*)\n([\s\S]*?)^```$/gm)]
    blocks.forEach(([, info, code], index) => {
      const name = /(?:^|\s)file=([\w.-]+\.mjs)(?=\s|$)/.exec(info)?.[1]
      if (/(?:^|\s)run(?=\s|$)/.test(info)) samples.push({ file, name, code, expected: blocks[index + 1]?.[1] === 'text' ? blocks[index + 1][2] : undefined })
    })
  }
  const examples = path.join(root, 'docs/examples')
  for (const name of readdirSync(examples).filter((entry) => entry.endsWith('.mjs'))) samples.push({ file: 'docs/examples', name, code: readFileSync(path.join(examples, name), 'utf8') })
  const done = new Map() // the translations repeat the samples of the English README
  for (const { file, name, code, expected } of samples) {
    let result = done.get(code)
    if (!result) {
      const folder = mkdtempSync(path.join(tmpdir(), 'bridrail-readme-'))
      try {
        symlinkSync(modules, path.join(folder, 'node_modules'), 'junction')
        writeFileSync(path.join(folder, name), code)
        result = spawnSync(process.execPath, [name], { cwd: folder, env, encoding: 'utf8', timeout: 60_000 })
        done.set(code, result)
      } finally { rmSync(folder, { recursive: true, force: true }) }
    }
    const problem = result.status !== 0 ? result.stderr || String(result.error) : expected !== undefined && result.stdout.trimEnd() !== expected.trimEnd() ? `it printed something else:\n${result.stdout}` : undefined
    if (problem) failed += 1
    console.log(`${problem ? 'FAIL' : 'ok  '} ${file} ${name}${problem ? `: ${problem}` : ''}`)
  }
  console.log(`${samples.length} samples, ${done.size} different`)
}
process.exitCode = failed > 0 ? 1 : 0
