import { describe, expect, it, vi } from 'vitest'
import type { ProviderUsageSnapshot } from '@shared/providerUsage'
import {
  createCodexUsageFetcher,
  filterRateLimitsByExpiry,
  parseCodexTokenCountLine,
  parseCodexUsageHttp,
  resolveCodexHome,
  type CodexRateLimits
} from '../codexUsage'
import { UsageHttpError, type UsageFetchContext } from '../types'

interface MockFileSystem {
  files?: Record<string, string>
  dirs?: Record<string, string[]>
  stats?: Record<string, { mtimeMs: number; isDirectory: boolean }>
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '')
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function createMockReaders(mock: MockFileSystem) {
  const fileMap = new Map<string, string>()
  for (const [k, v] of Object.entries(mock.files ?? {})) {
    fileMap.set(normalizePath(k), v)
  }

  const dirMap = new Map<string, string[]>()
  for (const [k, v] of Object.entries(mock.dirs ?? {})) {
    dirMap.set(normalizePath(k), v)
  }

  const statMap = new Map<string, { mtimeMs: number; isDirectory: boolean }>()
  for (const [k, v] of Object.entries(mock.stats ?? {})) {
    statMap.set(normalizePath(k), v)
  }

  return {
    readFile: async (p: string) => {
      const content = fileMap.get(normalizePath(p))
      if (content === undefined) throw new Error(`ENOENT: ${p}`)
      return content
    },
    listDir: async (p: string) => {
      const list = dirMap.get(normalizePath(p))
      if (list === undefined) throw new Error(`ENOENT: ${p}`)
      return list
    },
    stat: async (p: string) => {
      const s = statMap.get(normalizePath(p))
      if (s === undefined) throw new Error(`ENOENT: ${p}`)
      return s
    }
  }
}

/** Builds file, dir, and stat maps for a mock sessions/YYYY/MM/DD rollout tree. */
function sessionsFixture(
  sessionFiles: Record<string, string>,
  extraFiles: Record<string, string> = {}
): MockFileSystem {
  const base = '/home/u/.codex/sessions'
  const files: Record<string, string> = { ...extraFiles }
  const dirs: Record<string, string[]> = { [base]: [] }
  const stats: Record<string, { mtimeMs: number; isDirectory: boolean }> = {}

  let fileIndex = 0
  for (const [relPath, content] of Object.entries(sessionFiles)) {
    const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
    const parts = cleanRel.split('/')
    if (parts.length < 4) continue
    const [year, month, day] = parts
    const filename = parts.slice(3).join('/')
    const fullPath = `${base}/${year}/${month}/${day}/${filename}`

    files[fullPath] = content
    stats[fullPath] = { mtimeMs: 1000 + fileIndex * 1000, isDirectory: false }
    fileIndex++

    if (!dirs[base].includes(year)) {
      dirs[base].push(year)
      stats[`${base}/${year}`] = { mtimeMs: 1000, isDirectory: true }
    }

    const yearDir = `${base}/${year}`
    dirs[yearDir] ??= []
    if (!dirs[yearDir].includes(month)) {
      dirs[yearDir].push(month)
      stats[`${yearDir}/${month}`] = { mtimeMs: 1000, isDirectory: true }
    }

    const monthDir = `${yearDir}/${month}`
    dirs[monthDir] ??= []
    if (!dirs[monthDir].includes(day)) {
      dirs[monthDir].push(day)
      stats[`${monthDir}/${day}`] = { mtimeMs: 1000, isDirectory: true }
    }

    const dayDir = `${monthDir}/${day}`
    dirs[dayDir] ??= []
    if (!dirs[dayDir].includes(filename)) {
      dirs[dayDir].push(filename)
    }
  }

  return { files, dirs, stats }
}

function createFakeContext(overrides: Partial<UsageFetchContext> = {}): UsageFetchContext {
  return {
    now: 1_790_000_000_000,
    env: {},
    homeDir: '/home/u',
    platform: 'linux',
    fetch: vi.fn(),
    getSecret: () => '',
    log: vi.fn(),
    ...overrides
  }
}

describe('codexUsage', () => {
  describe('resolveCodexHome', () => {
    it('uses CODEX_HOME when defined in env', () => {
      expect(resolveCodexHome({ CODEX_HOME: '/custom/codex' }, '/home/u')).toBe('/custom/codex')
    })

    it('defaults to ~/.codex when CODEX_HOME is unset', () => {
      const home = resolveCodexHome({}, '/home/u')
      expect(normalizePath(home)).toBe('/home/u/.codex')
    })
  })

  describe('parseCodexUsageHttp', () => {
    it('parses the documented response shape with primary and secondary windows', () => {
      const now = 1_790_000_000_000
      const raw = {
        plan_type: 'plus',
        rate_limit: {
          allowed: true,
          limit_reached: false,
          primary_window: {
            used_percent: 42.5,
            limit_window_seconds: 18000,
            reset_after_seconds: 3600
          },
          secondary_window: {
            used_percent: 15,
            limit_window_seconds: 604800,
            reset_after_seconds: 86400
          }
        },
        credits: {
          has_credits: true,
          unlimited: false,
          balance: 50.5
        }
      }

      const parsed = parseCodexUsageHttp(raw, now)
      expect(parsed.planName).toBe('plus')
      expect(parsed.windows).toHaveLength(2)

      expect(parsed.windows[0]).toEqual({
        id: 'primary',
        label: 'Session',
        subtitle: '5-hour window',
        percentUsed: 42.5,
        resetsAt: now + 3600 * 1000,
        windowMinutes: 300
      })

      expect(parsed.windows[1]).toEqual({
        id: 'secondary',
        label: 'Weekly',
        subtitle: '7-day window',
        percentUsed: 15,
        resetsAt: now + 86400 * 1000,
        windowMinutes: 10080
      })

      expect(parsed.credits).toEqual([
        {
          label: 'Credits',
          balance: 50.5,
          unit: 'credits',
          unlimited: false
        }
      ])
    })

    it('parses alternative field names (JSONL-style resets_at and window_minutes)', () => {
      const now = 1_790_000_000_000
      const rawAlt = {
        plan_type: 'team',
        rate_limits: {
          primary: {
            used_percent: 85,
            window_minutes: 300,
            resets_at: 1790010000
          },
          secondary: {
            used_percent: 10,
            window_minutes: 10080,
            resets_at: '2026-10-01T00:00:00Z'
          }
        },
        credits: {
          unlimited: true,
          balance: '99.5'
        }
      }

      const parsed = parseCodexUsageHttp(rawAlt, now)
      expect(parsed.planName).toBe('team')
      expect(parsed.windows).toHaveLength(2)
      expect(parsed.windows[0].id).toBe('primary')
      expect(parsed.windows[0].percentUsed).toBe(85)
      expect(parsed.windows[0].resetsAt).toBe(1790010000 * 1000)
      expect(parsed.windows[1].id).toBe('secondary')
      expect(parsed.windows[1].percentUsed).toBe(10)
      expect(parsed.windows[1].resetsAt).toBe(Date.parse('2026-10-01T00:00:00Z'))
      expect(parsed.credits).toEqual([
        {
          label: 'Credits',
          balance: 99.5,
          unit: 'credits',
          unlimited: true
        }
      ])
    })

    it('defensively handles null, primitives, and unexpected shapes without throwing', () => {
      const now = 1_790_000_000_000
      expect(parseCodexUsageHttp(null, now)).toEqual({
        planName: null,
        windows: [],
        credits: []
      })
      expect(parseCodexUsageHttp('invalid json', now)).toEqual({
        planName: null,
        windows: [],
        credits: []
      })
      expect(parseCodexUsageHttp({}, now)).toEqual({
        planName: null,
        windows: [],
        credits: []
      })
      expect(parseCodexUsageHttp({ rate_limit: { primary_window: null } }, now)).toEqual({
        planName: null,
        windows: [],
        credits: []
      })
    })
  })

  describe('filterRateLimitsByExpiry', () => {
    it('preserves both windows when both are active (resets_at > nowSeconds)', () => {
      const limits: CodexRateLimits = {
        primary: { used_percent: 40, window_minutes: 300, resets_at: 2000 },
        secondary: { used_percent: 15, window_minutes: 10080, resets_at: 5000 }
      }
      expect(filterRateLimitsByExpiry(limits, 1000)).toEqual(limits)
    })

    it('returns null when both windows are expired (resets_at <= nowSeconds)', () => {
      const limits: CodexRateLimits = {
        primary: { used_percent: 50, window_minutes: 300, resets_at: 1000 },
        secondary: { used_percent: 20, window_minutes: 10080, resets_at: 999 }
      }
      expect(filterRateLimitsByExpiry(limits, 1000)).toBeNull()
    })

    it('drops expired primary and retains active secondary', () => {
      const limits: CodexRateLimits = {
        primary: { used_percent: 91, window_minutes: 300, resets_at: 1000 },
        secondary: { used_percent: 20, window_minutes: 10080, resets_at: 3000 }
      }
      const filtered = filterRateLimitsByExpiry(limits, 1500)
      expect(filtered).toEqual({
        primary: null,
        secondary: { used_percent: 20, window_minutes: 10080, resets_at: 3000 }
      })
    })

    it('regression #120: drops an expired primary at 91% used so stale limits do not persist', () => {
      const limits: CodexRateLimits = {
        limit_id: 'codex',
        primary: { used_percent: 91, window_minutes: 300, resets_at: 1000 },
        secondary: null
      }
      expect(filterRateLimitsByExpiry(limits, 1001)).toBeNull()
    })
  })

  describe('parseCodexTokenCountLine', () => {
    it('extracts payload from top-level token_count event', () => {
      const line = JSON.stringify({
        type: 'token_count',
        rate_limits: { primary: { used_percent: 12 } },
        info: { total_token_usage: { total_tokens: 3500 } }
      })
      const payload = parseCodexTokenCountLine(line)
      expect(payload?.type).toBe('token_count')
      const limits = payload?.rate_limits as Record<string, unknown>
      expect((limits?.primary as Record<string, unknown>)?.used_percent).toBe(12)
    })

    it('extracts payload from wrapped event_msg with token_count', () => {
      const line = JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          rate_limits: { primary: { used_percent: 65 } }
        }
      })
      const payload = parseCodexTokenCountLine(line)
      expect(payload?.type).toBe('token_count')
      const limits = payload?.rate_limits as Record<string, unknown>
      expect((limits?.primary as Record<string, unknown>)?.used_percent).toBe(65)
    })

    it('returns null for non-token_count events, invalid JSON, or empty string', () => {
      expect(parseCodexTokenCountLine('')).toBeNull()
      expect(parseCodexTokenCountLine('   ')).toBeNull()
      expect(parseCodexTokenCountLine('{ not valid json')).toBeNull()
      expect(parseCodexTokenCountLine(JSON.stringify({ type: 'user_message' }))).toBeNull()
      expect(
        parseCodexTokenCountLine(
          JSON.stringify({ type: 'event_msg', payload: { type: 'agent_status' } })
        )
      ).toBeNull()
    })
  })

  describe('JSONL session scan', () => {
    it('picks the newest rollout file and scans lines from the end to find the latest event', async () => {
      const ctx = createFakeContext({ now: 1_790_000_000_000 })
      const nowSeconds = ctx.now / 1000

      const authContent = JSON.stringify({
        tokens: { access_token: 'fake-oauth-token' }
      })

      const olderFile = [
        JSON.stringify({
          type: 'token_count',
          rate_limits: {
            primary: { used_percent: 20, window_minutes: 300, resets_at: nowSeconds + 1000 }
          }
        })
      ].join('\n')

      const newerFile = [
        JSON.stringify({
          type: 'token_count',
          rate_limits: {
            primary: { used_percent: 10, window_minutes: 300, resets_at: nowSeconds + 1000 }
          }
        }),
        JSON.stringify({ type: 'other_event', data: 'ignore me' }),
        JSON.stringify({
          type: 'token_count',
          rate_limits: {
            primary: { used_percent: 75, window_minutes: 300, resets_at: nowSeconds + 1000 }
          },
          info: { total_token_usage: { total_tokens: 4200 } }
        })
      ].join('\n')

      const readers = createMockReaders(
        sessionsFixture(
          {
            '2026/09/26/rollout-older.jsonl': olderFile,
            '2026/09/26/rollout-newer.jsonl': newerFile
          },
          { '/home/u/.codex/auth.json': authContent }
        )
      )

      const fetcher = createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat,
        enableHttp: false
      })

      const snapshot: ProviderUsageSnapshot = await fetcher.fetch(ctx)
      expect(snapshot.brand).toBe('openai')
      expect(snapshot.available).toBe(true)
      expect(snapshot.limitsAvailable).toBe(true)
      expect(snapshot.source).toBe('session-log')
      expect(snapshot.windows).toHaveLength(1)
      expect(snapshot.windows[0].id).toBe('primary')
      expect(snapshot.windows[0].percentUsed).toBe(75)
    })

    it('ignores non-numeric folders beside the year folders', async () => {
      const ctx = createFakeContext()
      const nowSeconds = ctx.now / 1000
      const file = JSON.stringify({
        type: 'token_count',
        rate_limits: {
          primary: { used_percent: 40, window_minutes: 300, resets_at: nowSeconds + 1000 }
        }
      })
      const fixture = sessionsFixture(
        { '2026/09/26/rollout-1.jsonl': file },
        // BOM-prefixed, as Notepad or Windows PowerShell 5.1 would save it.
        { '/home/u/.codex/auth.json': '\uFEFF' + JSON.stringify({ tokens: { access_token: 't' } }) }
      )
      const base = '/home/u/.codex/sessions'
      for (const name of ['archived', 'backups']) {
        fixture.dirs![base].push(name)
        fixture.stats![`${base}/${name}`] = { mtimeMs: 1000, isDirectory: true }
        fixture.dirs![`${base}/${name}`] = []
      }
      const readers = createMockReaders(fixture)

      const snapshot = await createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat,
        enableHttp: false
      }).fetch(ctx)

      expect(snapshot.windows[0]?.percentUsed).toBe(40)
    })
  })

  describe('credentials and auth states', () => {
    it('returns signed-out snapshot when auth.json is missing', async () => {
      const ctx = createFakeContext()
      const readers = createMockReaders({
        files: {},
        dirs: {},
        stats: {}
      })

      const fetcher = createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat
      })

      const snapshot = await fetcher.fetch(ctx)
      expect(snapshot.brand).toBe('openai')
      expect(snapshot.signedOut).toBe(true)
      expect(snapshot.available).toBe(false)
      // `join` yields backslashes on Windows; only the shape matters.
      expect(snapshot.error).toMatch(/^No Codex login found in .*\.codex\. Run `codex login`\.$/)
    })

    it('handles API-key-only login (OPENAI_API_KEY set, no tokens)', async () => {
      const ctx = createFakeContext()
      const readers = createMockReaders({
        files: {
          '/home/u/.codex/auth.json': JSON.stringify({ OPENAI_API_KEY: 'sk-test-key-123' })
        }
      })

      const fetcher = createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat
      })

      const snapshot = await fetcher.fetch(ctx)
      expect(snapshot.brand).toBe('openai')
      expect(snapshot.source).toBe('api-key')
      expect(snapshot.available).toBe(true)
      expect(snapshot.limitsAvailable).toBe(false)
      expect(snapshot.windows).toEqual([])
      expect(snapshot.error).toBeNull()
    })

    it('marks signedOut: true when HTTP endpoint returns 401', async () => {
      const ctx = createFakeContext()
      const readers = createMockReaders({
        files: {
          '/home/u/.codex/auth.json': JSON.stringify({
            tokens: { access_token: 'expired_token' }
          })
        }
      })

      const fetchMock = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'Unauthorized'
      })
      ctx.fetch = fetchMock

      const fetcher = createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat
      })

      const snapshot = await fetcher.fetch(ctx)
      expect(snapshot.brand).toBe('openai')
      expect(snapshot.signedOut).toBe(true)
      expect(snapshot.source).toBe('oauth-api')
      expect(snapshot.error).toBe('Codex login expired. Run `codex login`.')
    })

    it('falls back to session logs when HTTP request fails with non-401 error', async () => {
      const ctx = createFakeContext({ now: 1_790_000_000_000 })
      const nowSeconds = ctx.now / 1000

      const sessionFile = JSON.stringify({
        type: 'token_count',
        rate_limits: {
          primary: { used_percent: 55, window_minutes: 300, resets_at: nowSeconds + 2000 }
        }
      })

      const readers = createMockReaders(
        sessionsFixture(
          { '2026/09/26/rollout-1.jsonl': sessionFile },
          {
            '/home/u/.codex/auth.json': JSON.stringify({
              tokens: { access_token: 'valid_token' }
            })
          }
        )
      )

      const fetchMock = vi.fn().mockRejectedValue(new UsageHttpError(500, 'Server Error'))
      ctx.fetch = fetchMock

      const fetcher = createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat
      })

      const snapshot = await fetcher.fetch(ctx)
      expect(snapshot.brand).toBe('openai')
      expect(snapshot.source).toBe('session-log')
      expect(snapshot.available).toBe(true)
      expect(snapshot.limitsAvailable).toBe(true)
      expect(snapshot.windows).toHaveLength(1)
      expect(snapshot.windows[0].percentUsed).toBe(55)
      expect(ctx.log).toHaveBeenCalledWith(
        expect.stringContaining('Codex HTTP usage failed, falling back to session logs')
      )
    })

    it('returns limitsAvailable: false when session logs contain token usage but no active rate limits', async () => {
      const ctx = createFakeContext({ now: 1_790_000_000_000 })
      const sessionFile = JSON.stringify({
        type: 'token_count',
        info: { total_token_usage: { total_tokens: 5000 } }
      })

      const readers = createMockReaders({
        files: {
          '/home/u/.codex/auth.json': JSON.stringify({
            tokens: { access_token: 'valid_token' }
          }),
          '/home/u/.codex/sessions/2026/09/26/rollout-1.jsonl': sessionFile
        },
        dirs: {
          '/home/u/.codex/sessions': ['2026'],
          '/home/u/.codex/sessions/2026': ['09'],
          '/home/u/.codex/sessions/2026/09': ['26'],
          '/home/u/.codex/sessions/2026/09/26': ['rollout-1.jsonl']
        },
        stats: {
          '/home/u/.codex/sessions/2026': { mtimeMs: 1000, isDirectory: true },
          '/home/u/.codex/sessions/2026/09': { mtimeMs: 1000, isDirectory: true },
          '/home/u/.codex/sessions/2026/09/26': { mtimeMs: 1000, isDirectory: true },
          '/home/u/.codex/sessions/2026/09/26/rollout-1.jsonl': {
            mtimeMs: 1000,
            isDirectory: false
          }
        }
      })

      const fetcher = createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat,
        enableHttp: false
      })

      const snapshot = await fetcher.fetch(ctx)
      expect(snapshot.brand).toBe('openai')
      expect(snapshot.source).toBe('session-log')
      expect(snapshot.available).toBe(true)
      expect(snapshot.limitsAvailable).toBe(false)
      expect(snapshot.windows).toEqual([])
      expect(snapshot.error).toBeNull()
    })

    it('returns error when session logs contain neither rate limits nor token usage', async () => {
      const ctx = createFakeContext({ now: 1_790_000_000_000 })
      const readers = createMockReaders({
        files: {
          '/home/u/.codex/auth.json': JSON.stringify({
            tokens: { access_token: 'valid_token' }
          })
        },
        dirs: {
          '/home/u/.codex/sessions': []
        },
        stats: {}
      })

      const fetcher = createCodexUsageFetcher({
        readFile: readers.readFile,
        listDir: readers.listDir,
        stat: readers.stat,
        enableHttp: false
      })

      const snapshot = await fetcher.fetch(ctx)
      expect(snapshot.brand).toBe('openai')
      expect(snapshot.source).toBe('session-log')
      expect(snapshot.available).toBe(false)
      expect(snapshot.limitsAvailable).toBe(false)
      expect(snapshot.error).toBe(
        'No Codex usage data found. Use Codex CLI with a ChatGPT subscription to see usage.'
      )
    })
  })
})
