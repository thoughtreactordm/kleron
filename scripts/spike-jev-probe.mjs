#!/usr/bin/env node
// WS23-1 spike — probe the Jev decision contract on TypeSafe direct, Vercel AI
// Gateway, and OpenRouter. Throwaway: not shipped, not imported by the app.
//
//   TYPESAFE_API_KEY=… AI_GATEWAY_API_KEY=… OPENROUTER_API_KEY=… \
//     node scripts/spike-jev-probe.mjs [--only typesafe,vercel-gateway,openrouter] [--runs 10]
//
// Every transport gets the same semantic request (one choice, one score, two
// yes/no questions), translated into that transport's native wire shape. A
// transport without a key still records the bad-key error shape. Fixtures land
// in src/main/services/decision/__tests__/fixtures/<transport>.json with keys,
// request ids, and generation ids scrubbed.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_DIR = join(ROOT, 'src/main/services/decision/__tests__/fixtures')

const args = process.argv.slice(2)
const argValue = (flag) => {
  const i = args.indexOf(flag)
  return i >= 0 ? args[i + 1] : undefined
}
const RUNS = Number(argValue('--runs') ?? 10)
const ONLY = argValue('--only')?.split(',')
const TIMEOUT_MS = 20_000

// ── The shared semantic request ─────────────────────────────────────────────

const STATE = [
  'Delegated task: Summarize the public API of src/main/services/SecretsService.ts',
  'and list every method that touches Electron safeStorage. Do not modify files.',
  '',
  'Preloaded: src/main/services/SecretsService.ts (6.1 KB)'
].join('\n')

const TASK_CLASSES = {
  'read-digest': 'Summarize or extract from files/docs that are already provided',
  search: 'Locate code, symbols, or facts across the repository',
  codegen: 'Write new code or edit existing code',
  review: 'Critique or analyze code, a diff, or a design',
  writing: 'Produce prose: docs, specs, commit or PR text',
  reasoning: 'Multi-step judgment: design, debugging, planning'
}
// Ordered, index 0 = complexity 1. Both native contracts take score criteria as
// an ARRAY (zero-indexed), not a { level: description } map.
const COMPLEXITY_LEVELS = [
  'Trivial, mechanical',
  'Simple, well-specified',
  'Moderate, some judgment',
  'Hard, subtle or cross-cutting',
  'Expert-level, ambiguous or high-stakes'
]

/** @param {'noul' | 'boolean'} yesNoType */
function questions(yesNoType) {
  return {
    taskClass: {
      type: 'choice',
      instructions: 'What kind of work is this delegated task?',
      criteria: TASK_CLASSES
    },
    complexity: {
      type: 'score',
      instructions: 'How demanding is this task for a model?',
      criteria: COMPLEXITY_LEVELS
    },
    needsWrite: { type: yesNoType, instructions: 'The task requires modifying or creating files.' },
    needsVision: { type: yesNoType, instructions: 'The task involves images or screenshots.' }
  }
}

// ~200k tokens of filler — well past Jev's ~32k state limit.
const OVERSIZE_STATE = 'The quick brown fox jumps over the lazy dog. '.repeat(20_000)
const BAD_KEY = 'sk-probe-invalid-key-0000000000000000'

// ── Transports ──────────────────────────────────────────────────────────────

const TRANSPORTS = {
  typesafe: {
    envKey: 'TYPESAFE_API_KEY',
    model: 'jev-latest',
    unknownModel: 'jev-does-not-exist',
    build: ({ key, model, state }) => ({
      url: 'https://api.typesafe.ai/v1/systemone',
      headers: { Authorization: `Bearer ${key}` },
      body: { state, model, questions: questions('noul') }
    })
  },
  'vercel-gateway': {
    envKey: 'AI_GATEWAY_API_KEY',
    model: 'typesafe-ai/jev',
    unknownModel: 'typesafe-ai/jev-does-not-exist',
    // Headers mirror @ai-sdk/gateway 4.0.x GatewayEvaluationModel + createGateway.
    build: ({ key, model, state }) => ({
      url: 'https://ai-gateway.vercel.sh/v4/ai/evaluation-model',
      headers: {
        Authorization: `Bearer ${key}`,
        'ai-gateway-protocol-version': '0.0.1',
        'ai-gateway-auth-method': 'api-key',
        'ai-evaluation-model-specification-version': '4',
        'ai-model-id': model
      },
      body: { state, questions: questions('boolean') }
    })
  },
  openrouter: {
    envKey: 'OPENROUTER_API_KEY',
    model: 'typesafe/jev-1.13',
    unknownModel: 'typesafe/jev-does-not-exist',
    // Not chat/completions (400 "is a decisions model"): a dedicated alpha
    // route outside /api/v1, taking the TypeSafe-native body.
    build: ({ key, model, state }) => ({
      url: 'https://openrouter.ai/api/alpha/decisions',
      headers: {
        Authorization: `Bearer ${key}`,
        'HTTP-Referer': 'https://github.com/kleron',
        'X-Title': 'Kleron WS23-1 probe'
      },
      body: { state, model, questions: questions('noul') }
    })
  }
}

// ── HTTP + scrubbing ────────────────────────────────────────────────────────

const KEPT_HEADERS = [
  'content-type',
  'x-typesafe-request-id',
  'x-vercel-id',
  'retry-after',
  'retry-after-ms'
]

async function send(req) {
  const started = performance.now()
  try {
    const res = await fetch(req.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...req.headers },
      body: JSON.stringify(req.body),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
    const ms = Math.round(performance.now() - started)
    const text = await res.text()
    let body
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
    const headers = Object.fromEntries(
      KEPT_HEADERS.filter((h) => res.headers.has(h)).map((h) => [h, res.headers.get(h)])
    )
    return { ok: res.ok, status: res.status, ms, headers, body }
  } catch (err) {
    return { ok: false, status: 0, ms: Math.round(performance.now() - started), error: String(err) }
  }
}

const SECRET_KEYS = Object.values(TRANSPORTS)
  .map((t) => process.env[t.envKey])
  .filter(Boolean)
const ID_FIELDS = new Set([
  'id',
  'request_id',
  'requestId',
  'generation_id',
  'generationId',
  'user_id',
  'x-typesafe-request-id',
  'x-vercel-id'
])

function scrub(value, key) {
  if (typeof value === 'string') {
    if (key && ID_FIELDS.has(key)) return '<scrubbed>'
    let out = value
    for (const secret of SECRET_KEYS) out = out.split(secret).join('<scrubbed-key>')
    return out
  }
  if (Array.isArray(value)) return value.map((v) => scrub(v))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v, k)]))
  }
  return value
}

/** Request as recorded in the fixture: no auth, oversize state elided. */
function describe(req) {
  const headers = { ...req.headers }
  if (headers.Authorization) headers.Authorization = 'Bearer <key>'
  const body = { ...req.body }
  if (typeof body.state === 'string' && body.state.length > 2000)
    body.state = `<${body.state.length} chars>`
  return { url: req.url, headers, body }
}

const percentile = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]

// ── Probe ───────────────────────────────────────────────────────────────────

async function probe(id, t) {
  const key = process.env[t.envKey]
  const fixture = {
    transport: id,
    probedAt: new Date().toISOString(),
    keyed: Boolean(key),
    model: t.model,
    request: null,
    success: null,
    errors: {},
    latency: null
  }
  log(`\n▶ ${id}${key ? '' : ` (no ${t.envKey} — bad-key probe only)`}`)

  const build = (opts) => t.build({ model: t.model, state: STATE, ...opts })

  fixture.errors.badKey = await capture('bad key', build({ key: BAD_KEY }))
  if (!key) return fixture

  const req = build({ key })
  const res = await send(req)
  log(`  request → ${res.status} (${res.ms} ms)`)
  fixture.request = describe(req)
  if (!res.ok) {
    fixture.errors.primary = res
    log('  ✗ request failed — skipping error + latency probes')
    return fixture
  }
  fixture.success = res

  fixture.errors.oversizeState = await capture(
    'oversize state',
    build({ key, state: OVERSIZE_STATE })
  )
  fixture.errors.unknownModel = await capture(
    'unknown model',
    build({ key, model: t.unknownModel })
  )

  const samples = []
  for (let i = 0; i < RUNS; i++) {
    const res = await send(build({ key }))
    samples.push(res.ok ? res.ms : null)
  }
  const ok = samples.filter((s) => s !== null).sort((a, b) => a - b)
  fixture.latency = {
    runs: RUNS,
    failures: samples.length - ok.length,
    p50Ms: ok.length ? percentile(ok, 50) : null,
    p95Ms: ok.length ? percentile(ok, 95) : null,
    samplesMs: samples
  }
  log(
    `  latency p50 ${fixture.latency.p50Ms} ms · p95 ${fixture.latency.p95Ms} ms · ${fixture.latency.failures} failed`
  )
  return fixture
}

async function capture(label, req) {
  const res = await send(req)
  log(`  ${label} → ${res.status}`)
  return { request: describe(req), ...res }
}

function log(line) {
  process.stdout.write(`${line}\n`)
}

mkdirSync(FIXTURE_DIR, { recursive: true })
for (const [id, t] of Object.entries(TRANSPORTS)) {
  if (ONLY && !ONLY.includes(id)) continue
  const fixture = scrub(await probe(id, t))
  const file = join(FIXTURE_DIR, `${id}.json`)
  writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`)
  log(`  wrote ${file.slice(ROOT.length + 1)}`)
}
