import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DiagnosticsLog, rotatedPath } from '../DiagnosticsLog'
import {
  sanitizeReport,
  serializeError,
  compactData,
  DIAG_MAX_MSG_CHARS
} from '@shared/diagnostics'

let dir: string

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-diag-'))
})

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true })
})

function readLines(file: string): Record<string, unknown>[] {
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

describe('DiagnosticsLog', () => {
  it('creates the directory and appends one parseable JSON line per entry', () => {
    const file = path.join(dir, 'nested', 'diagnostics.jsonl')
    const log = new DiagnosticsLog({ filePath: file })
    log.record({ src: 'main', level: 'info', tag: 'startup', msg: 'hello' })
    log.record({
      src: 'renderer',
      level: 'error',
      tag: 'vue:error',
      msg: 'boom',
      wc: 3,
      epoch: 'abcd',
      hmr: 2,
      data: { error: serializeError(new Error('boom')) }
    })

    const lines = readLines(file)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({ src: 'main', level: 'info', tag: 'startup', msg: 'hello' })
    expect(typeof lines[0].ts).toBe('string')
    expect(lines[1]).toMatchObject({ wc: 3, epoch: 'abcd', hmr: 2 })
    expect((lines[1].data as { error: { stack: string } }).error.stack).toContain('boom')
  })

  it('truncates oversized messages and keeps the ring bounded with a dropped count', () => {
    const log = new DiagnosticsLog({ filePath: path.join(dir, 'd.jsonl'), ringSize: 3 })
    const entry = log.record({
      src: 'main',
      level: 'info',
      tag: 'console',
      msg: 'x'.repeat(DIAG_MAX_MSG_CHARS + 500)
    })
    expect(entry.msg.length).toBeLessThan(DIAG_MAX_MSG_CHARS + 60)
    expect(entry.msg).toContain('truncated 500 chars')

    for (let i = 0; i < 5; i++) log.record({ src: 'main', level: 'info', tag: 't', msg: `${i}` })
    const dump = log.dump()
    expect(dump.entries.map((e) => e.msg)).toEqual(['2', '3', '4'])
    expect(dump.dropped).toBe(3)
    expect(log.dump(1).entries.map((e) => e.msg)).toEqual(['4'])
  })

  it('rotates generations when the size cap is exceeded and never grows past it', () => {
    const file = path.join(dir, 'rot.jsonl')
    const log = new DiagnosticsLog({ filePath: file, maxBytes: 400, keepRotated: 2 })
    for (let i = 0; i < 40; i++) {
      log.record({
        src: 'main',
        level: 'info',
        tag: 'console',
        msg: `entry ${i} ${'.'.repeat(40)}`
      })
    }
    expect(fs.statSync(file).size).toBeLessThanOrEqual(400)
    expect(fs.existsSync(rotatedPath(file, 1))).toBe(true)
    expect(fs.existsSync(rotatedPath(file, 2))).toBe(true)
    expect(fs.existsSync(rotatedPath(file, 3))).toBe(false)

    // Generation order is preserved: .2 is older than .1 is older than the live file.
    const newest = readLines(file).at(-1)?.msg as string
    const gen1Last = readLines(rotatedPath(file, 1)).at(-1)?.msg as string
    const gen2Last = readLines(rotatedPath(file, 2)).at(-1)?.msg as string
    const idx = (msg: string): number => Number(msg.split(' ')[1])
    expect(idx(gen2Last)).toBeLessThan(idx(gen1Last))
    expect(idx(gen1Last)).toBeLessThan(idx(newest))
  })

  it('picks up the existing file size so rotation accounts for a previous run', () => {
    const file = path.join(dir, 'resume.jsonl')
    fs.writeFileSync(file, 'x'.repeat(390) + '\n')
    const log = new DiagnosticsLog({ filePath: file, maxBytes: 400, keepRotated: 1 })
    log.record({ src: 'main', level: 'info', tag: 'console', msg: 'first after restart' })
    expect(fs.existsSync(rotatedPath(file, 1))).toBe(true)
    expect(readLines(file)).toHaveLength(1)
  })

  it('keeps the ring working when the disk path cannot be created', () => {
    const blocked = path.join(dir, 'file-not-dir')
    fs.writeFileSync(blocked, '')
    const log = new DiagnosticsLog({ filePath: path.join(blocked, 'diag.jsonl') })
    expect(log.writable).toBe(false)
    log.record({ src: 'main', level: 'warn', tag: 't', msg: 'still buffered' })
    expect(log.dump().entries).toHaveLength(1)
  })
})

describe('rotatedPath', () => {
  it('inserts the generation before the extension, or appends without one', () => {
    expect(rotatedPath(path.join('a', 'b.jsonl'), 1)).toBe(path.join('a', 'b.1.jsonl'))
    expect(rotatedPath('noext', 2)).toBe('noext.2')
  })
})

describe('compactData redaction', () => {
  it('masks known-sensitive keys (token/csrf/bearer/authorization/apiKey/secret) before they reach the log', () => {
    const out = compactData({
      csrfToken: 'nimbalyst-abc123',
      Authorization: 'Bearer sekrit',
      apiKey: 'sk-live-xyz',
      nested: { bearer: 'inner-secret', ok: 'plain value' },
      list: [{ token: 'x' }, { token: 'y' }],
      label: 'not sensitive'
    })

    expect(out.csrfToken).toBe('[redacted]')
    expect(out.Authorization).toBe('[redacted]')
    expect(out.apiKey).toBe('[redacted]')
    expect((out.nested as Record<string, unknown>).bearer).toBe('[redacted]')
    expect((out.nested as Record<string, unknown>).ok).toBe('plain value')
    expect(out.list).toEqual([{ token: '[redacted]' }, { token: '[redacted]' }])
    expect(out.label).toBe('not sensitive')
  })

  it('does not scrub ordinary data whose value merely looks credential-shaped', () => {
    const out = compactData({ message: 'user token was rejected by the server' })
    expect(out.message).toBe('user token was rejected by the server')
  })
})

describe('sanitizeReport', () => {
  it('drops payloads that are not reports and coerces the rest', () => {
    expect(sanitizeReport(null)).toBeNull()
    expect(sanitizeReport('nope')).toBeNull()
    expect(sanitizeReport({ level: 'loud', tag: 'x', msg: 'y' })).toBeNull()
    expect(sanitizeReport({ level: 'error', tag: '', msg: 'y' })).toBeNull()

    const report = sanitizeReport({
      level: 'error',
      tag: 'vue:error',
      msg: { not: 'a string' },
      data: { stack: 's'.repeat(10_000), nested: { deep: { deeper: { deepest: 'v' } } } },
      epoch: 'e',
      hmr: 4,
      extra: 'ignored'
    })
    expect(report).not.toBeNull()
    expect(report?.msg).toBe('{"not":"a string"}')
    expect((report?.data?.stack as string).length).toBeLessThan(6100)
    expect(report).not.toHaveProperty('extra')
    expect(report?.hmr).toBe(4)
  })
})
