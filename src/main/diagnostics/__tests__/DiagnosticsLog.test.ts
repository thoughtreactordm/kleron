import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiagnosticsLog, resolveDiagnosticsConfig, rotatedPath } from '../DiagnosticsLog'
import {
  sanitizeReport,
  serializeError,
  compactData,
  createReportBudget,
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

  it('keeps logging within maxBytes when a rotate rename is refused', () => {
    const file = path.join(dir, 'locked.jsonl')
    const log = new DiagnosticsLog({ filePath: file, maxBytes: 200, keepRotated: 1 })
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    })
    try {
      for (let i = 0; i < 20; i++) {
        log.record({ src: 'main', level: 'info', tag: 't', msg: `line ${i} ${'.'.repeat(30)}` })
      }
    } finally {
      rename.mockRestore()
    }
    expect(log.writable).toBe(true)
    expect(fs.statSync(file).size).toBeLessThanOrEqual(200)
    expect(readLines(file).at(-1)?.msg).toMatch(/^line 19 /)
  })

  it('goes quiet instead of growing when neither rotate nor truncate works', () => {
    const file = path.join(dir, 'stuck.jsonl')
    const log = new DiagnosticsLog({ filePath: file, maxBytes: 200, keepRotated: 1 })
    const busy = (): never => {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    }
    const rename = vi.spyOn(fs, 'renameSync').mockImplementation(busy)
    const truncate = vi.spyOn(fs, 'truncateSync').mockImplementation(busy)
    try {
      for (let i = 0; i < 20; i++) {
        log.record({ src: 'main', level: 'info', tag: 't', msg: `line ${i} ${'.'.repeat(30)}` })
      }
    } finally {
      rename.mockRestore()
      truncate.mockRestore()
    }
    expect(log.writable).toBe(false)
    expect(fs.statSync(file).size).toBeLessThanOrEqual(200)
    expect(log.dump().entries).toHaveLength(20)
  })

  it('keeps the ring working when the disk path cannot be created', () => {
    const blocked = path.join(dir, 'file-not-dir')
    fs.writeFileSync(blocked, '')
    const log = new DiagnosticsLog({ filePath: path.join(blocked, 'diag.jsonl') })
    expect(log.writable).toBe(false)
    log.record({ src: 'main', level: 'warn', tag: 't', msg: 'still buffered' })
    expect(log.dump().entries).toHaveLength(1)
  })

  it('when disabled, never touches disk but still populates the in-memory ring for dump()', () => {
    const file = path.join(dir, 'nested', 'diagnostics.jsonl')
    const log = new DiagnosticsLog({ filePath: file, enabled: false, ringSize: 2 })

    expect(fs.existsSync(path.dirname(file))).toBe(false)
    expect(log.writable).toBe(false)

    const e1 = log.record({ src: 'main', level: 'info', tag: 'startup', msg: 'one' })
    const e2 = log.record({ src: 'main', level: 'warn', tag: 'test', msg: 'two' })
    const e3 = log.record({ src: 'main', level: 'error', tag: 'test', msg: 'three' })
    expect(e1.msg).toBe('one')
    expect(e2.msg).toBe('two')
    expect(e3.msg).toBe('three')
    expect(fs.existsSync(path.dirname(file))).toBe(false)
    expect(fs.existsSync(file)).toBe(false)

    const dump = log.dump()
    expect(dump.entries.map((e) => e.msg)).toEqual(['two', 'three'])
    expect(dump.dropped).toBe(1)
    expect(dump.filePath).toBe(file)
  })
})

describe('resolveDiagnosticsConfig', () => {
  it('auto resolves to disabled in a packaged build', () => {
    expect(resolveDiagnosticsConfig({ mode: 'auto', consoleTee: true }, true)).toEqual({
      enabled: false,
      consoleTee: false
    })
  })

  it('auto resolves to enabled in an unpackaged (dev) build', () => {
    expect(resolveDiagnosticsConfig({ mode: 'auto', consoleTee: true }, false)).toEqual({
      enabled: true,
      consoleTee: true
    })
  })

  it('on stays enabled even when packaged', () => {
    expect(resolveDiagnosticsConfig({ mode: 'on', consoleTee: true }, true)).toEqual({
      enabled: true,
      consoleTee: true
    })
  })

  it('off stays disabled even when unpackaged (dev)', () => {
    expect(resolveDiagnosticsConfig({ mode: 'off', consoleTee: true }, false)).toEqual({
      enabled: false,
      consoleTee: false
    })
  })

  it('consoleTee can never be true once the master switch is off', () => {
    expect(resolveDiagnosticsConfig({ mode: 'off', consoleTee: true }, false).consoleTee).toBe(
      false
    )
  })

  it('consoleTee follows the setting while enabled', () => {
    expect(resolveDiagnosticsConfig({ mode: 'on', consoleTee: false }, false).consoleTee).toBe(
      false
    )
    expect(resolveDiagnosticsConfig({ mode: 'on', consoleTee: true }, false).consoleTee).toBe(true)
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

  it('lets a finite number through under a token-count key', () => {
    const out = compactData({
      preTokens: 120000,
      postTokens: 8000,
      compactionPreTokens: 120000,
      compactionPostTokens: 8000,
      tokenCount: 42,
      nested: { contextTokens: 16384 }
    })
    expect(out.preTokens).toBe(120000)
    expect(out.postTokens).toBe(8000)
    expect(out.compactionPreTokens).toBe(120000)
    expect(out.compactionPostTokens).toBe(8000)
    expect(out.tokenCount).toBe(42)
    expect((out.nested as Record<string, unknown>).contextTokens).toBe(16384)
  })

  it('still redacts strings and non-finite numbers under token-count keys', () => {
    const out = compactData({
      preTokens: '120000',
      postTokens: Number.NaN,
      tokenCount: Number.POSITIVE_INFINITY,
      tokens: [120000]
    })
    expect(out.preTokens).toBe('[redacted]')
    expect(out.postTokens).toBe('[redacted]')
    expect(out.tokenCount).toBe('[redacted]')
    expect(out.tokens).toEqual(['[redacted]'])
  })

  it('redacts bare and auth-shaped token keys even when the value is a finite number', () => {
    const out = compactData({
      token: 7,
      tokens: 8,
      authToken: 9,
      accessTokens: 10,
      sessionTokenCount: 11
    })
    expect(out.token).toBe('[redacted]')
    expect(out.tokens).toBe('[redacted]')
    expect(out.authToken).toBe('[redacted]')
    expect(out.accessTokens).toBe('[redacted]')
    expect(out.sessionTokenCount).toBe('[redacted]')
  })

  it('redacts a credential under every token key, count-like ones included', () => {
    const secret = 'sk-ant-0123456789'
    const keys = [
      'token',
      'accessToken',
      'access_token',
      'authToken',
      'refreshToken',
      'idToken',
      'preTokens',
      'postTokens',
      'contextTokens',
      'tokenCount',
      'token_count'
    ]
    const out = compactData(Object.fromEntries(keys.map((key) => [key, secret])))
    expect(out).toEqual(Object.fromEntries(keys.map((key) => [key, '[redacted]'])))
    expect(JSON.stringify(compactData({ usage: { preTokens: { value: secret } } }))).not.toContain(
      secret
    )
  })

  it('redacts a number whose key only ends like a count', () => {
    const out = compactData({ tokenAccount: 12345678, idToken: 7 })
    expect(out).toEqual({ tokenAccount: '[redacted]', idToken: '[redacted]' })
  })

  it('still redacts numbers under credential keys, even token-shaped ones', () => {
    const out = compactData({ apiKey: 123, secret: 42, csrfToken: 7, password: 9 })
    expect(out.apiKey).toBe('[redacted]')
    expect(out.secret).toBe('[redacted]')
    expect(out.csrfToken).toBe('[redacted]')
    expect(out.password).toBe('[redacted]')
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

describe('createReportBudget', () => {
  it('allows up to the limit per window, then refuses until the oldest ages out', () => {
    const allow = createReportBudget(2, 1000)
    expect(allow(0)).toBe(true)
    expect(allow(10)).toBe(true)
    expect(allow(20)).toBe(false)
    expect(allow(999)).toBe(false)
    expect(allow(1000)).toBe(true)
    expect(allow(1005)).toBe(false)
    expect(allow(1010)).toBe(true)
  })
})
