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
 * the current on-disk format. Run under vite-node, which loads the TS sources.
 *
 * What's in it:
 *   - a git repo with a little code and passing `typecheck`/`lint`/`test`
 *     scripts, plus `.kleron/checks.json` (the Verify column, WS43-3)
 *   - `spec-demo`: a spec with a decision table, headings with and without
 *     block ids, and a paragraph block id (anchors, WS43-2; chips, WS43-4)
 *   - workstream WS1 bound to that spec, and cards in every column whose
 *     specRefs cover each case: several cards on one decision, a case variant,
 *     a heading block, a paragraph block, an anchor written by ensureAnchor,
 *     a stale anchor (Missing anchors footer), a planning card citing its plan
 *     section (the plan excerpt in a planned card's agent context, WS43-5)
 *   - `notes`: a second doc linking into the spec (backlinks)
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { KanbanService } from '../src/main/services/KanbanService'
import { WorkstreamService } from '../src/main/services/WorkstreamService'
import { WikiService } from '../src/main/services/WikiService'
import { CHECKS_FILE, serializeChecksFile, suggestChecksFile } from '../src/shared/checks'

const MARKER = '.kleron-test-project'
const target = path.resolve(process.argv[2] ?? path.join(os.homedir(), 'kleron-test-project'))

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

// ── Code ─────────────────────────────────────────────────────────────────────
write(MARKER, 'Created by `npm run test-project` in the Kleron repo. Safe to delete.\n')
write('.gitignore', 'node_modules/\n.kleron/local/\n')
write(
  'README.md',
  `# Kleron test project

A throwaway project for trying Kleron features. Rebuild it with
\`npm run test-project\` from the Kleron repo (this wipes local changes).
`
)
const scripts = {
  typecheck: 'node --check src/csv.js && node --check src/retry.js',
  lint: 'node scripts/lint.js',
  test: 'node --test'
}
write(
  'package.json',
  JSON.stringify({ name: 'kleron-test-project', private: true, type: 'module', scripts }, null, 2) +
    '\n'
)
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

// ── .kleron ──────────────────────────────────────────────────────────────────
const root = () => target
const workstreams = new WorkstreamService(root)
const kanban = new KanbanService(root, workstreams)
const wiki = new WikiService(root)

await kanban.init()

// What the setup banner would suggest for these scripts (WS43-3).
write(
  `.kleron/${CHECKS_FILE}`,
  serializeChecksFile(suggestChecksFile({ scripts, files: ['package.json'] }))
)

await wiki.create({
  name: 'spec-demo',
  title: 'Spec demo',
  body: `# Spec demo

A small spec for trying the spec-to-ship features: decision ids, block ids and
section chips.

## Decisions

| Id | Decision |
| --- | --- |
| D1 | Exports stream rows to disk instead of building the file in memory. |
| D2 | A failed write retries three times before the export fails. |
| D3 | Nobody cites this decision, so it shows no chip. |

## CSV writer ^csv-writer

Writes rows as they arrive, quoting fields per RFC 4180.

### Quoting

Fields with commas, quotes or newlines are wrapped in double quotes.

## Retries

A retry waits a fixed delay. Backoff is out of scope for v1. ^retry-rule

## Progress

The export reports progress as rows written, not as a percentage.

## Plan ^plan

Cut into cards: stream rows (D1), a full disk (D1), quoting, retries (D2), the
fixed retry delay and progress reporting.

## Out of scope

Excel output, compression.
`
})

await wiki.create({
  name: 'notes',
  title: 'Notes',
  body: `# Notes

Scratch notes. The export design lives in [[spec-demo]], and the retry rule in
[[spec-demo#Retries]].
`
})

// Cites a heading that has no id yet, so Kleron writes \`^progress\` (WS43-2).
const progress = await wiki.ensureAnchor('spec-demo', 'Progress')

const { tag } = workstreams.createWorkstream({
  tag: 'WS1', // explicit: the bare default numbering would mint `WA`
  name: 'CSV export',
  description: 'Stream CSV exports to disk with retries and progress.',
  spec: 'spec-demo'
})

const card = (input) => kanban.createCard({ workstream: tag, priority: 'medium', ...input })

const plan = await card({
  title: 'Plan the CSV export',
  status: 'done',
  labels: ['planning'],
  // The plan section its cards get as agent context (K34).
  specRef: 'spec-demo#^plan',
  body: 'Break [[spec-demo]] into cards.'
})
const stream = await card({
  title: 'Stream export rows to disk',
  status: 'in-review',
  specRef: 'spec-demo#D1',
  plannedFrom: plan.taskId,
  body: 'Write each row as it is produced.'
})
const disk = await card({
  title: 'Handle a full disk mid-export',
  status: 'todo',
  specRef: 'spec-demo#d1', // case variant: groups with D1
  plannedFrom: plan.taskId,
  dependsOn: [stream.taskId]
})
const quoting = await card({
  title: 'Quote CSV fields',
  status: 'done',
  specRef: 'spec-demo#^csv-writer',
  plannedFrom: plan.taskId
})
const retries = await card({
  title: 'Retry failed writes',
  status: 'in-progress',
  specRef: 'spec-demo#D2',
  plannedFrom: plan.taskId
})
const retryDelay = await card({
  title: 'Fixed retry delay',
  status: 'agent-todo',
  specRef: 'spec-demo#^retry-rule',
  plannedFrom: plan.taskId,
  dependsOn: [retries.taskId]
})
const bar = await card({
  title: 'Progress reporting',
  status: 'backlog',
  specRef: progress.ref,
  plannedFrom: plan.taskId
})
await kanban.updateCard(plan.taskId, {
  planned: [stream, disk, quoting, retries, retryDelay, bar].map((c) => c.taskId)
})

await card({
  title: 'Gzip exports',
  status: 'blocked',
  specRef: 'spec-demo#^compression', // stale: listed under Missing anchors
  body: 'Its section was cut from the spec.'
})
await card({ title: 'Tidy README', status: 'todo', priority: 'low', workstream: undefined })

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
