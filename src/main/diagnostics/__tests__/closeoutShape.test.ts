import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compactData, serializeError } from '@shared/diagnostics'
import { DiagnosticsLog } from '../DiagnosticsLog'
import { buildBugReportBundle, selectBundleEntries } from '../bugReportBundle'

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', isPackaged: false, getVersion: () => '0.0.0', on: vi.fn() },
  dialog: { showErrorBox: vi.fn() },
  ipcMain: { on: vi.fn(), handle: vi.fn() }
}))

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-closeout-'))
})
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('C1 serializeError enrichment', () => {
  it('omits the source text V8 quotes in JSON.parse errors', () => {
    let err: unknown
    try {
      JSON.parse('{"apiKey":sk-secret-value}')
    } catch (e) {
      err = e
    }
    const out = serializeError(err)
    expect(JSON.stringify(out)).not.toContain('sk-secret-value')
    expect(out.message).toContain('<source omitted> is not valid JSON')
  })

  it('copies errno fields when present', () => {
    const err = Object.assign(new Error('nope'), {
      code: 'ENOENT',
      errno: -2,
      syscall: 'open',
      path: '/x/y'
    })
    expect(serializeError(err)).toMatchObject({
      code: 'ENOENT',
      errno: -2,
      syscall: 'open',
      path: '/x/y'
    })
  })

  it('serializes one level of cause recursively, depth-capped', () => {
    const inner = Object.assign(new Error('inner'), { code: 'E1' })
    const outer = new Error('outer', { cause: inner })
    const out = serializeError(outer)
    expect(out.cause).toMatchObject({ message: 'inner', code: 'E1' })
  })

  it('serializes AggregateError errors as names/messages only, capped', () => {
    const agg = new AggregateError([new Error('a'), new TypeError('b')], 'many')
    const out = serializeError(agg)
    expect(out.errors).toEqual([
      { name: 'Error', message: 'a' },
      { name: 'TypeError', message: 'b' }
    ])
  })

  it('drops non-string/number enrichment fields', () => {
    const err = Object.assign(new Error('x'), { code: { nested: true }, port: 8080, hostname: 'h' })
    const out = serializeError(err)
    expect('code' in out).toBe(false)
    expect(out.port).toBe(8080)
    expect(out.hostname).toBe('h')
  })
})

describe('C8 compactData key cap', () => {
  it('caps top-level and nested keys at 50', () => {
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`k${i}`, i]))
    const out = compactData({ many, other: 1 })
    expect(Object.keys(out.many as object)).toHaveLength(50)
  })
})

describe('C7 sink safety valve', () => {
  it('drops debug/info beyond the bucket but always passes warn/error', () => {
    const log = new DiagnosticsLog({ filePath: path.join(dir, 'd.jsonl'), enabled: false })
    for (let i = 0; i < 520; i++) log.record({ src: 'main', level: 'info', tag: 't', msg: `m${i}` })
    expect(log.sinkDropped).toBeGreaterThan(0)
    const dropped = log.sinkDropped
    log.record({ src: 'main', level: 'warn', tag: 't', msg: 'kept' })
    expect(log.dump().entries.at(-1)).toMatchObject({ level: 'warn', msg: 'kept' })
    expect(log.sinkDropped).toBe(dropped)
    expect(log.dump().sinkDropped).toBe(log.sinkDropped)
  })
})

describe('C4 rotation header', () => {
  it('writes a self-describing header line after rotation', () => {
    const file = path.join(dir, 'd.jsonl')
    const log = new DiagnosticsLog({ filePath: file, maxBytes: 400, keepRotated: 1 })
    log.setRotationHeader(() => ({
      pid: 42,
      version: '1.2.3',
      packaged: false,
      electron: 'x',
      platform: 'win32'
    }))
    for (let i = 0; i < 30; i++)
      log.record({ src: 'main', level: 'info', tag: 't', msg: `entry-${i}` })
    const current = fs.readFileSync(file, 'utf8')
    expect(current).toContain('diagnostics log rotated')
    expect(current).toContain('"version":"1.2.3"')
  })
})

describe('C3 bundle severity tail + metadata', () => {
  it('selects a window around the last warn/error plus the most recent lines', () => {
    const ring = Array.from({ length: 20 }, (_, i) => ({
      ts: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`,
      src: 'main' as const,
      level: i === 5 ? ('error' as const) : ('info' as const),
      tag: 't',
      msg: `m${i}`
    }))
    const sel = selectBundleEntries(ring, 6, true)
    const msgs = sel.map((e) => e.msg)
    expect(msgs).toContain('m5')
    expect(msgs).toContain('m19')
    expect(sel).toHaveLength(6)
    expect(new Set(msgs).size).toBe(msgs.length)
  })

  it('without an error context keeps plain last-N', () => {
    const ring = Array.from({ length: 10 }, (_, i) => ({
      ts: 't',
      src: 'main' as const,
      level: 'info' as const,
      tag: 't',
      msg: `m${i}`
    }))
    expect(selectBundleEntries(ring, 3, false).map((e) => e.msg)).toEqual(['m7', 'm8', 'm9'])
  })

  it('bundle carries diagnostics metadata', () => {
    const log = new DiagnosticsLog({ filePath: path.join(dir, 'd.jsonl'), enabled: false })
    log.record({ src: 'main', level: 'info', tag: 'a:b', msg: 'one' })
    log.record({ src: 'main', level: 'warn', tag: 'a:b', msg: 'two' })
    const bundle = buildBugReportBundle({
      log,
      appVersion: '1',
      electronVersion: '2',
      platform: 'win32',
      arch: 'x64',
      experienceMode: 'advanced',
      error: { title: 'boom' },
      diagnosticsConfig: { mode: 'auto', enabled: true, consoleTee: true }
    })
    expect(bundle.diagnosticsMeta?.byLevel).toMatchObject({ info: 1, warn: 1 })
    expect(bundle.diagnosticsMeta?.topTags).toEqual([{ tag: 'a:b', count: 2 }])
    expect(bundle.diagnosticsMeta?.diagnosticsConfig?.mode).toBe('auto')
    expect(typeof bundle.diagnosticsMeta?.osRelease).toBe('string')
  })
})

describe('C6 fold keys', () => {
  it('same message with different stacks does not fold together', async () => {
    const { foldKeyFor } = await import('../mainDiagnostics')
    const a = new Error('same')
    a.stack = 'Error: same\n    at foo (/a.ts:1:1)'
    const b = new Error('same')
    b.stack = 'Error: same\n    at bar (/b.ts:2:2)'
    expect(foldKeyFor('window:error', a)).not.toBe(foldKeyFor('window:error', b))
    expect(foldKeyFor('window:error', a)).toBe(foldKeyFor('window:error', a))
  })
})

describe('C2/C5 IPC recorder enrichment + flush', () => {
  it('records wc and syncMs, and flush emits held repeats', async () => {
    const { createIpcFailureRecorder } = await import('../mainDiagnostics')
    const records: Array<{ data?: Record<string, unknown> }> = []
    const fake = { record: (r: { data?: Record<string, unknown> }) => records.push(r) }
    let now = 1000
    const rec = createIpcFailureRecorder(fake as never, () => now)
    rec.failed('ch:x', [1], new Error('bad'), { wc: 7, syncMs: 12.34 })
    rec.failed('ch:x', [1], new Error('bad'), { wc: 7, syncMs: 12.34 })
    expect(records).toHaveLength(1)
    expect(records[0].data).toMatchObject({ wc: 7, syncMs: 12.3 })
    rec.flush()
    expect(records).toHaveLength(2)
    expect(records[1].data).toMatchObject({ repeats: 1 })
    now += 1
  })
})
