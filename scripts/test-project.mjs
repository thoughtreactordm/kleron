#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain-JS dev script, same as seed-jumbo-chat.mjs */
/**
 * Seed a throwaway Kleron test project, so features can be tried without
 * touching a real repo.
 *
 * Usage:
 *   npm run test-project                 # (re)creates ~/kleron-test-project
 *   npm run test-project -- <dir>        # somewhere else
 *
 * Re-running wipes and rebuilds the project. It only ever deletes a directory
 * that carries the `.kleron-test-project` marker this script writes, so it
 * cannot clobber a real repo. Open the result in Kleron as a space.
 *
 * The board, workstream and wiki are written through the app's own services
 * (KanbanService, WorkstreamService, WikiService), so the files always match
 * the current on-disk format.
 * Run under vite-node, which loads the TS sources.
 *
 * What's in it:
 *   - a git repo with a little code and passing `typecheck`/`lint`/`test` scripts
 *   - a board with a workstream and cards in every column, and two wiki docs
 *   - the card-status example widget (docs/widgets/examples) as a project
 *     widget, reading the board through the built-in `kleron.card` type
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { KanbanService } from '../src/main/services/KanbanService'
import { WorkstreamService } from '../src/main/services/WorkstreamService'
import { WikiService } from '../src/main/services/WikiService'

const MARKER = '.kleron-test-project'
const target = path.resolve(process.argv[2] ?? path.join(os.homedir(), 'kleron-test-project'))
const repo = path.resolve(import.meta.dirname, '..')

// ── Safety: only ever replace our own project ────────────────────────────────
if (fs.existsSync(target)) {
  if (!fs.existsSync(path.join(target, MARKER))) {
    console.error(
      `[test-project] ${target} exists and is not a test project (no ${MARKER}). ` +
        'Pick another directory or remove it yourself.'
    )
    process.exit(1)
  }
  fs.rmSync(target, { recursive: true, force: true })
}
fs.mkdirSync(target, { recursive: true })

const write = (rel, content) => {
  const file = path.join(target, rel)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}
const json = (value) => `${JSON.stringify(value, null, 2)}\n`

// ── Code ─────────────────────────────────────────────────────────────────────
write(MARKER, 'Created by `npm run test-project` in the Kleron repo. Safe to delete.\n')
write('.gitignore', 'node_modules/\n.kleron/local/\n')
write(
  'README.md',
  `# Kleron test project

A throwaway project for trying Kleron features. Rebuild it with
\`npm run test-project\` from the Kleron repo (this wipes local changes).

\`.kleron/widgets/card-status\` is a project widget that reads the board.
Trust it in Settings → Widgets, then open it from the command palette.
`
)
const scripts = {
  typecheck: 'node --check src/csv.js && node --check src/retry.js',
  lint: 'node scripts/lint.js',
  test: 'node --test'
}
write('package.json', json({ name: 'kleron-test-project', private: true, type: 'module', scripts }))
write(
  'src/csv.js',
  `/** Quote one CSV field per RFC 4180. */
export function quoteField(value) {
  const text = String(value ?? '')
  return /[",\\n\\r]/.test(text) ? \`"\${text.replace(/"/g, '""')}"\` : text
}

/** Serialize rows of fields as CSV text. */
export function toCsv(rows) {
  return rows.map((row) => row.map(quoteField).join(',')).join('\\n') + '\\n'
}
`
)
write(
  'src/retry.js',
  `/** Run \`fn\` up to \`attempts\` times, waiting \`delayMs\` between tries. */
export async function retry(fn, { attempts = 3, delayMs = 100 } = {}) {
  let last
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn()
    } catch (err) {
      last = err
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, delayMs))
    }
  }
  throw last
}
`
)
write(
  'src/csv.test.js',
  `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { quoteField, toCsv } from './csv.js'

test('quotes fields that need it', () => {
  assert.equal(quoteField('plain'), 'plain')
  assert.equal(quoteField('a,b'), '"a,b"')
  assert.equal(quoteField('say "hi"'), '"say ""hi"""')
})

test('joins rows', () => {
  assert.equal(toCsv([['a', 'b'], ['1', '2']]), 'a,b\\n1,2\\n')
})
`
)
write(
  'scripts/lint.js',
  `// Stand-in linter: flags \`console.log\` left in src/.
import fs from 'node:fs'
let failed = false
for (const file of fs.readdirSync('src')) {
  const text = fs.readFileSync(\`src/\${file}\`, 'utf8')
  text.split('\\n').forEach((line, i) => {
    if (line.includes('console.log')) {
      console.error(\`src/\${file}:\${i + 1}: unexpected console.log\`)
      failed = true
    }
  })
}
process.exit(failed ? 1 : 0)
`
)

// ── Widget: the card-status example, as a project widget ─────────────────────
const example = path.join(repo, 'docs/widgets/examples/card-status')
for (const file of fs.readdirSync(example)) {
  write(`.kleron/widgets/card-status/${file}`, fs.readFileSync(path.join(example, file)))
}

// ── .kleron: board, wiki, workstream ─────────────────────────────────────────
const root = () => target
const workstreams = new WorkstreamService(root)
const kanban = new KanbanService(root, workstreams)
const wiki = new WikiService(root)

kanban.init()

wiki.create({
  name: 'notes',
  title: 'Notes',
  body: `# Notes

Scratch notes. Order exports are tracked on the board under WS1.
`
})

const { tag } = workstreams.createWorkstream({
  tag: 'WS1', // explicit: the bare default numbering would mint `WA`
  name: 'Storefront',
  description: 'Catalogue, order export and gift cards for the shop.'
})

const card = (input) => kanban.createCard({ workstream: tag, priority: 'medium', ...input })

const exportCard = card({
  title: 'Export orders as CSV',
  status: 'in-review',
  labels: ['orders'],
  body: 'Stream order rows to disk through src/csv.js.'
})
card({
  title: 'Handle a full disk mid-export',
  status: 'todo',
  dependsOn: [exportCard.taskId]
})
card({ title: 'Product reviews', status: 'backlog', labels: ['catalogue'] })
const retries = card({ title: 'Retry failed order syncs', status: 'in-progress' })
card({
  title: 'Fixed retry delay',
  status: 'agent-todo',
  dependsOn: [retries.taskId]
})
card({ title: 'Gift card balances', status: 'done', labels: ['gifts'], priority: 'high' })
card({
  title: 'Restock alerts',
  status: 'blocked',
  body: 'Waiting on the supplier feed.',
  priority: 'urgent'
})
card({ title: 'Tidy README', status: 'todo', priority: 'low', workstream: undefined })

// ── Git ──────────────────────────────────────────────────────────────────────
const git = (...args) => execFileSync('git', args, { cwd: target, stdio: 'pipe' })
git('init', '-q', '-b', 'main')
git('add', '-A')
git(
  '-c',
  'user.name=Kleron Test',
  '-c',
  'user.email=test@kleron.invalid',
  'commit',
  '-q',
  '-m',
  'Seed test project'
)

console.log(`[test-project] Ready: ${target}`)
console.log('[test-project] Open it in Kleron as a space. Re-run to reset it.')
