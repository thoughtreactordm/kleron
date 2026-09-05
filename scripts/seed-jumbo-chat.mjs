#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain-JS dev script, same as audit-typography.mjs */
/**
 * WS20-1 — Jumbo chat fixture seeder (dev-only perf harness).
 *
 * Populates a Kleron chat.db with one synthetic ~1,000-message conversation
 * (markdown + fenced code blocks, thinking parts, multi-part tool rounds, diff
 * cards) plus ~50 small sibling conversations, so hydration / streaming /
 * summaries perf work has a realistic worst-case to measure against.
 *
 * IMPORTANT: this script deliberately does NOT import src/main/services/
 * ChatDatabase.ts — that module is electron-bound (app.getPath) and its
 * better-sqlite3 binary is rebuilt against Electron's ABI, so neither loads in
 * plain Node. Instead it uses node:sqlite (Node >= 22.5) and applies the exact
 * same .sql migrations from src/main/services/migrations/sql/, tracked in the
 * same _migrations table, so the produced schema is identical to the app's.
 * Row shapes are copied verbatim from createConversation / createMessage in
 * ChatDatabase.ts — keep them in sync if that code changes.
 *
 * Usage:
 *   npm run seed:jumbo -- --project /path/to/project        # resolve db like the app does
 *   npm run seed:jumbo -- --db /path/to/chat.db             # explicit db file
 * Options:
 *   --user-data <dir>   userData dir for --project resolution
 *                       (default: ~/.config/Kleron-dev — the `npm run dev` app)
 *   --messages <n>      jumbo conversation size (default 1000)
 *   --siblings <n>      sibling conversation count (default 50)
 *   --keep              do not delete previously seeded fixture conversations
 *
 * Previously seeded fixtures (titles prefixed "[perf-fixture]") are deleted
 * before seeding, so re-runs are idempotent.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MIGRATIONS_DIR = path.join(__dirname, '..', 'src', 'main', 'services', 'migrations', 'sql')
const FIXTURE_PREFIX = '[perf-fixture]'

// ── CLI args ────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = { messages: 1000, siblings: 50, keep: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--db') args.db = argv[++i]
    else if (a === '--project') args.project = argv[++i]
    else if (a === '--user-data') args.userData = argv[++i]
    else if (a === '--messages') args.messages = Number(argv[++i])
    else if (a === '--siblings') args.siblings = Number(argv[++i])
    else if (a === '--keep') args.keep = true
    else if (a === '--help' || a === '-h') {
      console.log('Usage: npm run seed:jumbo -- (--project <path> | --db <chat.db>)')
      console.log('       [--user-data <dir>] [--messages 1000] [--siblings 50] [--keep]')
      process.exit(0)
    } else {
      console.error(`Unknown argument: ${a}`)
      process.exit(1)
    }
  }
  return args
}

/** Mirror of dbPathForProject in ChatDatabase.ts. */
function dbPathForProject(userDataDir, projectPath) {
  const hash = crypto.createHash('sha256').update(projectPath).digest('hex').slice(0, 16)
  return path.join(userDataDir, 'chat', hash, 'chat.db')
}

// ── Migrations (same files, same tracking table as the app) ────────────────

function applyMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      appliedAt INTEGER NOT NULL
    )
  `)
  const applied = new Set(
    db
      .prepare('SELECT name FROM _migrations')
      .all()
      .map((r) => r.name)
  )
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b))
  for (const name of files) {
    if (applied.has(name)) continue
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, name), 'utf8')
    db.exec('BEGIN')
    try {
      db.exec(sql)
      db.prepare('INSERT INTO _migrations (name, appliedAt) VALUES (?, ?)').run(name, Date.now())
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
    console.log(`[migrations] Applied ${name}`)
  }
}

// ── Deterministic-ish content generation ───────────────────────────────────

/** mulberry32 PRNG — deterministic content across runs. */
function makeRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rng = makeRng(0x5eed)
const pick = (arr) => arr[Math.floor(rng() * arr.length)]
const randInt = (min, max) => min + Math.floor(rng() * (max - min + 1))

const TOPICS = [
  'panel layout persistence',
  'streaming delta batching',
  'sqlite hydration cost',
  'markdown render caching',
  'terminal reattach flow',
  'diff card extraction',
  'wiki backlink indexing',
  'kanban drag ordering'
]

const CODE_SAMPLES = [
  {
    lang: 'typescript',
    body: [
      'export interface FlushStats {',
      '  count: number',
      '  totalMs: number',
      '  maxMs: number',
      '}',
      '',
      'export function recordFlush(stats: FlushStats, durationMs: number): FlushStats {',
      '  return {',
      '    count: stats.count + 1,',
      '    totalMs: stats.totalMs + durationMs,',
      '    maxMs: Math.max(stats.maxMs, durationMs)',
      '  }',
      '}',
      '',
      'export function summarize(stats: FlushStats): string {',
      '  const mean = stats.count === 0 ? 0 : stats.totalMs / stats.count',
      '  return `${stats.count} flushes, mean ${mean.toFixed(2)}ms, max ${stats.maxMs.toFixed(2)}ms`',
      '}'
    ].join('\n')
  },
  {
    lang: 'vue',
    body: [
      '<template>',
      '  <div class="flex flex-col gap-2">',
      '    <UBadge v-for="row in rows" :key="row.id" variant="soft">',
      '      {{ row.label }} — {{ row.durationMs.toFixed(1) }}ms',
      '    </UBadge>',
      '  </div>',
      '</template>',
      '',
      '<script setup lang="ts">',
      "import { computed } from 'vue'",
      'const props = defineProps<{ measures: PerformanceMeasure[] }>()',
      'const rows = computed(() =>',
      '  props.measures.map((m, i) => ({ id: i, label: m.name, durationMs: m.duration }))',
      ')',
      '</script>'
    ].join('\n')
  },
  {
    lang: 'sql',
    body: [
      'SELECT c.id, c.title, COUNT(m.id) AS messageCount,',
      '       MAX(m.sortOrder) AS lastSort',
      'FROM conversations c',
      'LEFT JOIN messages m ON m.conversationId = c.id',
      'GROUP BY c.id',
      'ORDER BY c.pinned DESC, c.updatedAt DESC;'
    ].join('\n')
  },
  {
    lang: 'bash',
    body: [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'for f in src/renderer/src/components/chat/*.vue; do',
      '  lines=$(wc -l < "$f")',
      '  echo "$lines $f"',
      'done | sort -rn | head -20'
    ].join('\n')
  }
]

const PARAGRAPHS = [
  'Looking at the flame chart, most of the time is spent re-normalizing the entire message array on every streaming delta rather than appending in place. The fix is to coalesce consecutive text parts before they ever hit the reactive store.',
  'The conversation summaries query joins messages per conversation on every sidebar refresh. With a thousand-message conversation in the set, that join dominates the IPC round-trip, so denormalizing a preview column is the obvious next step.',
  'Hydration currently deserializes every part row eagerly, including tool results that are collapsed by default. A lazy parse keyed on part type would shave a meaningful slice off the conversation-switch cost.',
  'Rendering markdown for frozen messages on every keystroke is pure waste — the rendered HTML for a completed message never changes, so a per-part cache keyed by content hash holds up under streaming too.',
  'The scroll pinning logic forces a layout read inside the delta handler. Batching deltas behind requestAnimationFrame keeps the layout thrash to one read per frame regardless of how fast the CLI emits.',
  'Note that the FTS triggers fire per message insert, so bulk seeding inside a single transaction matters — without it the WAL grows unbounded and the seed takes minutes instead of seconds.'
]

const TOOL_ROUNDS = [
  {
    toolName: 'Read',
    summary: 'Read src/renderer/src/stores/chat.ts',
    filePath: 'src/renderer/src/stores/chat.ts',
    input: { file_path: 'src/renderer/src/stores/chat.ts', limit: 120 },
    result: () =>
      Array.from(
        { length: 40 },
        (_, i) => `${i + 1}\tconst line${i} = computeSomething(${i}) // representative payload`
      ).join('\n')
  },
  {
    toolName: 'Bash',
    summary: 'npm run typecheck',
    input: { command: 'npm run typecheck', description: 'Run typecheck' },
    result: () =>
      [
        '> typecheck',
        '> tsc --noEmit -p tsconfig.node.json --composite false',
        '',
        'Found 0 errors.'
      ]
        .join('\n')
        .repeat(3)
  },
  {
    toolName: 'Grep',
    summary: 'Search for appendPart call sites',
    input: { pattern: 'appendPart', path: 'src/renderer' },
    result: () =>
      Array.from(
        { length: 18 },
        (_, i) => `src/renderer/src/stores/chat.ts:${1400 + i * 7}:    appendPart(terminalId, part)`
      ).join('\n')
  },
  {
    toolName: 'Edit',
    summary: 'Edit src/renderer/src/components/chat/ChatMessageList.vue',
    filePath: 'src/renderer/src/components/chat/ChatMessageList.vue',
    input: {
      file_path: 'src/renderer/src/components/chat/ChatMessageList.vue',
      old_string: 'v-for="msg in messages"',
      new_string: 'v-for="msg in visibleMessages"'
    },
    result: () => 'The file has been updated successfully.'
  }
]

function makePatch(filePath, hunks) {
  const lines = [`--- a/${filePath}`, `+++ b/${filePath}`]
  for (let h = 0; h < hunks; h++) {
    const start = 10 + h * 40
    lines.push(`@@ -${start},7 +${start},9 @@`)
    lines.push(' function existingContext() {')
    lines.push('-  const old = slowPath()')
    lines.push('+  const next = fastPath()')
    lines.push('+  recordMeasure(next)')
    lines.push('   return render()')
    lines.push(' }')
  }
  return lines.join('\n')
}

function makeDiffCardPart() {
  const fileCount = randInt(1, 3)
  const files = Array.from({ length: fileCount }, (_, i) => {
    const filePath = `src/renderer/src/components/chat/File${i}${randInt(0, 99)}.vue`
    const hunks = randInt(1, 3)
    return {
      filePath,
      patch: makePatch(filePath, hunks),
      additions: hunks * 3,
      deletions: hunks
    }
  })
  return {
    type: 'diff-card',
    baselineSha: crypto.createHash('sha1').update(String(rng())).digest('hex'),
    cwd: '/home/dev/perf-fixture-project',
    files
  }
}

function makeMarkdownText(topic) {
  const sample = pick(CODE_SAMPLES)
  return [
    `### Findings on ${topic}`,
    '',
    pick(PARAGRAPHS),
    '',
    `Key points:`,
    `- measured on the jumbo fixture (${randInt(800, 1200)} messages)`,
    `- worst frame was ${randInt(18, 140)}ms before the change`,
    `- \`${pick(['appendPart', 'hydrateConversation', 'getConversationSummaries'])}\` is the hot path`,
    '',
    '```' + sample.lang,
    sample.body,
    '```',
    '',
    pick(PARAGRAPHS)
  ].join('\n')
}

/** Build the parts array for one synthetic agent message. */
function makeAgentParts(index) {
  const topic = pick(TOPICS)
  const parts = []

  // Thinking on ~40% of messages
  if (rng() < 0.4) {
    parts.push({
      type: 'thinking',
      text: `Considering ${topic}: ${pick(PARAGRAPHS)} I should verify against the store before answering.`
    })
  }

  // Multi-part tool rounds on ~50% of messages (2–4 use/result pairs)
  if (rng() < 0.5) {
    const rounds = randInt(2, 4)
    for (let r = 0; r < rounds; r++) {
      const tool = pick(TOOL_ROUNDS)
      const callId = `toolu_${index}_${r}_${Math.floor(rng() * 1e9).toString(36)}`
      parts.push({
        type: 'tool-use',
        toolName: tool.toolName,
        callId,
        summary: tool.summary,
        ...(tool.filePath ? { filePath: tool.filePath } : {}),
        toolInput: tool.input
      })
      parts.push({ type: 'tool-result', callId, content: tool.result(), isError: rng() < 0.05 })
    }
  }

  // Main markdown body (always)
  parts.push({ type: 'text', text: makeMarkdownText(topic) })

  // Diff card on ~15% of messages
  if (rng() < 0.15) {
    parts.push(makeDiffCardPart())
  }

  return parts
}

/** Mirror of buildFlatContent in stores/chat.ts for the part types we emit. */
function flatContent(parts) {
  return parts
    .map((p) => {
      if (p.type === 'text') return p.text
      if (p.type === 'diff-card') {
        const total = p.files.reduce((s, f) => s + f.additions + f.deletions, 0)
        return `[${p.files.length} file${p.files.length === 1 ? '' : 's'} changed, ${total} modifications]`
      }
      return ''
    })
    .filter(Boolean)
    .join('\n\n')
}

// ── Row insertion (shapes copied from ChatDatabase.ts) ─────────────────────

function insertConversation(db, { id, title, createdAt, updatedAt }) {
  db.prepare(
    `INSERT INTO conversations (id, title, pinned, agentIcon, createdAt, updatedAt, sessionIds, titleManuallySet, composerSelection, cwd)
     VALUES (?, ?, 0, ?, ?, ?, NULL, 0, NULL, NULL)`
  ).run(id, title, 'simple-icons:claude', createdAt, updatedAt)
}

function insertMessage(db, conversationId, msg) {
  db.prepare(
    `INSERT INTO messages (id, conversationId, role, content, displayContent, timestamp, terminalId, agentLabel, agentIcon, gagGif, sortOrder)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?)`
  ).run(
    msg.id,
    conversationId,
    msg.role,
    msg.content,
    msg.timestamp,
    msg.terminalId ?? null,
    msg.agentLabel ?? null,
    msg.agentIcon ?? null,
    msg.sortOrder
  )
  if (msg.parts) {
    const insertPart = db.prepare(
      `INSERT INTO message_parts (messageId, partIndex, type, data) VALUES (?, ?, ?, ?)`
    )
    for (let i = 0; i < msg.parts.length; i++) {
      const { type, ...data } = msg.parts[i]
      insertPart.run(msg.id, i, type, JSON.stringify(data))
    }
  }
}

function seedConversation(db, { title, messageCount, baseTime, richAgentParts }) {
  const convId = crypto.randomUUID()
  insertConversation(db, {
    id: convId,
    title,
    createdAt: baseTime,
    updatedAt: baseTime + messageCount * 30_000
  })

  let partsTotal = 0
  let lastContent = null
  for (let i = 0; i < messageCount; i++) {
    const isUser = i % 2 === 0
    const timestamp = new Date(baseTime + i * 30_000).toISOString()
    if (isUser) {
      lastContent = `Dig into ${pick(TOPICS)} next — ${pick(PARAGRAPHS).slice(0, 120)}`
      insertMessage(db, convId, {
        id: crypto.randomUUID(),
        role: 'user',
        content: lastContent,
        timestamp,
        sortOrder: i
      })
    } else {
      const parts = richAgentParts
        ? makeAgentParts(i)
        : [{ type: 'text', text: `${pick(PARAGRAPHS)}\n\nShort follow-up on ${pick(TOPICS)}.` }]
      partsTotal += parts.length
      lastContent = flatContent(parts)
      insertMessage(db, convId, {
        id: crypto.randomUUID(),
        role: 'agent',
        content: lastContent,
        timestamp,
        terminalId: `chat-stream:${convId}`,
        agentLabel: 'Claude',
        agentIcon: 'simple-icons:claude',
        sortOrder: i,
        parts
      })
    }
  }
  // WS20-4: the app maintains these denormalized columns in createMessage, and
  // the 012 backfill ran before these inserts — so seeded rows must set them.
  db.prepare('UPDATE conversations SET messageCount = ?, lastMessagePreview = ? WHERE id = ?').run(
    messageCount,
    lastContent,
    convId
  )

  return { convId, partsTotal }
}

// ── Main ───────────────────────────────────────────────────────────────────

function main() {
  const args = parseArgs(process.argv.slice(2))

  let dbPath
  if (args.db) {
    dbPath = path.resolve(args.db)
  } else if (args.project) {
    const userData = args.userData
      ? path.resolve(args.userData)
      : path.join(os.homedir(), '.config', 'Kleron-dev')
    dbPath = dbPathForProject(userData, path.resolve(args.project))
  } else {
    console.error('Provide --project <projectPath> or --db <chat.db path>. See --help.')
    process.exit(1)
  }

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.error(`Migrations dir not found: ${MIGRATIONS_DIR}`)
    process.exit(1)
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  console.log(`[seed] Target db: ${dbPath}`)

  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  applyMigrations(db)

  const started = performance.now()
  db.exec('BEGIN')
  try {
    if (!args.keep) {
      const removed = db
        .prepare(`DELETE FROM conversations WHERE title LIKE ?`)
        .run(`${FIXTURE_PREFIX}%`)
      if (removed.changes > 0) {
        console.log(`[seed] Removed ${removed.changes} previously seeded fixture conversation(s)`)
      }
    }

    const now = Date.now()
    const jumbo = seedConversation(db, {
      title: `${FIXTURE_PREFIX} Jumbo — ${args.messages} messages`,
      messageCount: args.messages,
      baseTime: now - args.messages * 30_000,
      richAgentParts: true
    })
    console.log(
      `[seed] Jumbo conversation ${jumbo.convId}: ${args.messages} messages, ${jumbo.partsTotal} parts`
    )

    for (let s = 0; s < args.siblings; s++) {
      seedConversation(db, {
        title: `${FIXTURE_PREFIX} Sibling ${String(s + 1).padStart(2, '0')} — ${pick(TOPICS)}`,
        messageCount: randInt(2, 6),
        baseTime: now - (s + 2) * 3_600_000,
        richAgentParts: false
      })
    }
    console.log(`[seed] ${args.siblings} sibling conversations`)

    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }

  const msgCount = db.prepare('SELECT COUNT(*) AS n FROM messages').get().n
  const partCount = db.prepare('SELECT COUNT(*) AS n FROM message_parts').get().n
  const convCount = db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n
  db.close()

  console.log(
    `[seed] Done in ${(performance.now() - started).toFixed(0)}ms — db now holds ` +
      `${convCount} conversations, ${msgCount} messages, ${partCount} parts`
  )
}

main()
