import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentBrand } from '@shared/adapters/types'
import type { CliCommandOutcome } from '../cliCommand'
import { makeUsageSnapshot, type ProviderUsageSnapshot } from '@shared/providerUsage'
import { IDLE_TIMEOUT_MS, POLL_INTERVAL_MS, ProviderUsageService } from '../ProviderUsageService'
import { createClaudeUsageFetcher } from '../claudeUsage'
import { createCodexUsageFetcher } from '../codexUsage'
import type { ProviderUsageFetcher, UsageFetchContext } from '../types'

function snapshotFor(brand: 'claude', now: number, percent: number): ProviderUsageSnapshot {
  return makeUsageSnapshot(brand, {
    updatedAt: now,
    available: true,
    source: 'oauth-api',
    windows: [
      {
        id: 'session',
        label: 'Session',
        percentUsed: percent,
        resetsAt: null,
        windowMinutes: 300
      }
    ]
  })
}

describe('ProviderUsageService', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_790_000_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  function build(fetchImpl: ProviderUsageFetcher['fetch']): {
    service: ProviderUsageService
    published: ProviderUsageSnapshot[]
    fetch: ReturnType<typeof vi.fn>
  } {
    const fetch = vi.fn(fetchImpl)
    const published: ProviderUsageSnapshot[] = []
    const service = new ProviderUsageService({
      fetchers: [{ brand: 'claude', fetch }],
      now: () => Date.now(),
      env: {},
      homeDir: '/home/u',
      platform: 'linux',
      fetch: vi.fn() as unknown as typeof globalThis.fetch,
      getSecret: () => '',
      publish: (s) => published.push(s),
      log: () => {}
    })
    return { service, published, fetch }
  }

  it('fetches once for get() and shares the in-flight promise', async () => {
    let resolve!: (s: ProviderUsageSnapshot) => void
    const { service, fetch } = build(
      () =>
        new Promise<ProviderUsageSnapshot>((r) => {
          resolve = r
        })
    )
    const a = service.get('claude')
    const b = service.refresh('claude')
    expect(fetch).toHaveBeenCalledTimes(1)
    resolve(snapshotFor('claude', Date.now(), 12))
    expect(await a).toBe(await b)
    expect(await service.get('claude')).toMatchObject({ windows: [{ percentUsed: 12 }] })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('refetch replaces a cached sign-out and never reuses an in-flight fetch', async () => {
    const signedOut = makeUsageSnapshot('claude', { updatedAt: Date.now(), signedOut: true })
    let resolveStale!: (s: ProviderUsageSnapshot) => void
    const { service, fetch } = build(() => Promise.resolve(signedOut))
    await service.get('claude')
    fetch.mockImplementationOnce(
      () =>
        new Promise<ProviderUsageSnapshot>((r) => {
          resolveStale = r
        })
    )
    void service.refresh('claude')
    fetch.mockImplementationOnce(() => Promise.resolve(snapshotFor('claude', Date.now(), 5)))
    const fresh = service.refetch('claude')
    resolveStale(signedOut)
    expect(await fresh).toMatchObject({ windows: [{ percentUsed: 5 }] })
    expect((await service.get('claude'))?.signedOut).toBeFalsy()
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('answers unmetered for brands without a fetcher and never publishes', async () => {
    const { service, published } = build(async (ctx) => snapshotFor('claude', ctx.now, 0))
    const snap = await service.get('ollama')
    expect(snap).toMatchObject({ brand: 'ollama', unmetered: true, available: true })
    expect(published).toEqual([])
    expect(service.brands()).toEqual(['claude'])
  })

  it('keeps the last good windows when a refresh fails', async () => {
    let fail = false
    const { service } = build(async (ctx) => {
      if (fail) throw new Error('offline')
      return snapshotFor('claude', ctx.now, 40)
    })
    await service.refresh('claude')
    fail = true
    const degraded = await service.refresh('claude')
    expect(degraded.error).toBe('offline')
    expect(degraded.available).toBe(true)
    expect(degraded.windows[0].percentUsed).toBe(40)
  })

  it('does not hide a sign-out behind the last good windows', async () => {
    let signedOut = false
    const { service } = build(async (ctx) =>
      signedOut
        ? makeUsageSnapshot('claude', {
            updatedAt: ctx.now,
            signedOut: true,
            error: 'Claude rejected the login'
          })
        : snapshotFor('claude', ctx.now, 40)
    )
    await service.refresh('claude')
    signedOut = true
    const after = await service.refresh('claude')
    expect(after.signedOut).toBe(true)
    expect(after.available).toBe(false)
    expect(after.windows).toEqual([])
  })

  it('polls while active, coalesces bursts, and sleeps after the idle timeout', async () => {
    const { service, fetch, published } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
    service.recordActivity('claude')
    service.recordActivity('claude')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(published).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    expect(fetch).toHaveBeenCalledTimes(2)

    // The tick exactly at the idle timeout still polls; the next one sleeps.
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(Date.now() - 1_790_000_000_000).toBe(IDLE_TIMEOUT_MS)
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)
    expect(fetch).toHaveBeenCalledTimes(3)

    // Activity wakes it again with an immediate fetch.
    service.recordActivity('claude')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(4)

    service.dispose()
  })

  it("honours a fetcher's own activity gap", async () => {
    const fetch = vi.fn(async (ctx: UsageFetchContext) => snapshotFor('claude', ctx.now, 1))
    const service = new ProviderUsageService({
      fetchers: [{ brand: 'claude', activityMinGapMs: 10 * 60 * 1000, fetch }],
      now: () => Date.now(),
      log: () => {}
    })
    service.recordActivity('claude')
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    service.recordActivity('claude')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    // The activity inside the gap gets its trailing fetch when the gap ends.
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000)
    expect(fetch).toHaveBeenCalledTimes(2)
    service.recordActivity('claude')
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  describe('setBackgroundBrands', () => {
    it('polls without activity and never sleeps while the brand is in the set', async () => {
      const { service, fetch } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
      service.setBackgroundBrands(['claude'])
      await vi.advanceTimersByTimeAsync(0)
      expect(fetch).toHaveBeenCalledTimes(1)
      // Well past the idle timeout, it keeps polling every interval.
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 4)
      expect(fetch).toHaveBeenCalledTimes(5)
      service.dispose()
    })

    it('skips the immediate fetch when one ran within the interval', async () => {
      const { service, fetch } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
      service.recordActivity('claude')
      await vi.advanceTimersByTimeAsync(0)
      service.setBackgroundBrands(['claude'])
      service.setBackgroundBrands(['claude'])
      await vi.advanceTimersByTimeAsync(0)
      expect(fetch).toHaveBeenCalledTimes(1)
      service.dispose()
    })

    it('falls back to the idle rule once the set is cleared', async () => {
      const { service, fetch } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
      service.setBackgroundBrands(['claude'])
      await vi.advanceTimersByTimeAsync(0)
      service.setBackgroundBrands([])
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 4)
      // No activity was ever recorded, so the first tick finds it idle and sleeps.
      expect(fetch).toHaveBeenCalledTimes(1)
      service.dispose()
    })

    it("paces an idle brand by the fetcher's background gap", async () => {
      const fetch = vi.fn(async (ctx: UsageFetchContext) =>
        makeUsageSnapshot('kiro', { updatedAt: ctx.now, available: true })
      )
      const service = new ProviderUsageService({
        fetchers: [{ brand: 'kiro', backgroundMinGapMs: POLL_INTERVAL_MS * 4, fetch }],
        now: () => Date.now(),
        log: () => {}
      })
      service.setBackgroundBrands(['kiro'])
      await vi.advanceTimersByTimeAsync(0)
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)
      expect(fetch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
      expect(fetch).toHaveBeenCalledTimes(2)
      // Activity (just after that fetch, so no immediate one) restores the
      // normal cadence: every tick polls, inside the background gap too.
      service.recordActivity('kiro')
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
      expect(fetch).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
      expect(fetch).toHaveBeenCalledTimes(4)
      service.dispose()
    })

    it('ignores brands without a fetcher', async () => {
      const { service, fetch } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
      service.setBackgroundBrands(['cursor'])
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2)
      expect(fetch).not.toHaveBeenCalled()
      expect(service.getAll()).toEqual([])
      service.dispose()
    })
  })

  it('follows a turn that ends inside the gap with one trailing fetch', async () => {
    const { service, fetch } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
    service.recordActivity('claude') // turn starts: immediate fetch
    await vi.advanceTimersByTimeAsync(20_000)
    service.recordActivity('claude') // turn ends 20s later
    service.recordActivity('claude') // a second event in the same gap adds nothing
    await vi.advanceTimersByTimeAsync(0)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(40_000)
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  // The trailing fetch was scheduled against the fetch it followed. Another
  // fetch since then already covers the activity, and a second one would land
  // inside the gap the fetcher asked for (ten minutes for Claude).
  it('drops the trailing fetch when another fetch ran in the meantime', async () => {
    const { service, fetch } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
    service.recordActivity('claude')
    await vi.advanceTimersByTimeAsync(20_000)
    service.recordActivity('claude') // trailing fetch due in 40s
    await vi.advanceTimersByTimeAsync(30_000)
    await service.refresh('claude') // a manual refresh gets there first
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(fetch).toHaveBeenCalledTimes(2)
    service.dispose()
  })

  // Activity after that intervening fetch found the old timer still set and
  // scheduled nothing, so it waited for the next poll. It gets a trailing fetch
  // a full gap after the intervening fetch, never sooner.
  it('follows activity after an intervening fetch with a trailing fetch a gap later', async () => {
    const { service, fetch } = build(async (ctx) => snapshotFor('claude', ctx.now, 1))
    await vi.advanceTimersByTimeAsync(1_000)
    service.recordActivity('claude') // t=1s: immediate fetch
    await vi.advanceTimersByTimeAsync(9_000)
    service.recordActivity('claude') // t=10s: trailing fetch due at t=61s
    await vi.advanceTimersByTimeAsync(20_000)
    await service.refresh('claude') // t=30s: a manual refresh
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10_000)
    service.recordActivity('claude') // t=40s: after the manual refresh
    await vi.advanceTimersByTimeAsync(25_000) // t=65s: past the old timer
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(24_000) // t=89s: still inside the gap
    expect(fetch).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1_000) // t=90s: a gap after the manual refresh
    expect(fetch).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetch).toHaveBeenCalledTimes(3)
    service.dispose()
  })

  it('passes a per-call context stamped with the fetch time', async () => {
    let seen: UsageFetchContext | null = null
    const { service } = build(async (ctx) => {
      seen = ctx
      return snapshotFor('claude', ctx.now, 0)
    })
    await service.refresh('claude')
    expect(seen).toMatchObject({ now: 1_790_000_000_000, homeDir: '/home/u', platform: 'linux' })
  })

  describe('probeSignIn', () => {
    const signedOut = (): ProviderUsageSnapshot =>
      makeUsageSnapshot('claude', { updatedAt: Date.now(), signedOut: true, error: 'no login' })

    function buildProbe(checkSignedOut: ProviderUsageFetcher['checkSignedOut']): {
      service: ProviderUsageService
      published: ProviderUsageSnapshot[]
      fetch: ReturnType<typeof vi.fn>
    } {
      const fetch = vi.fn(async () => snapshotFor('claude', Date.now(), 10))
      const published: ProviderUsageSnapshot[] = []
      const service = new ProviderUsageService({
        fetchers: [{ brand: 'claude', fetch, checkSignedOut }],
        now: () => Date.now(),
        publish: (s) => published.push(s),
        log: () => {}
      })
      return { service, published, fetch }
    }

    it('publishes a signed-out snapshot without fetching', async () => {
      const { service, published, fetch } = buildProbe(async () => signedOut())
      await service.probeSignIn()
      expect(fetch).not.toHaveBeenCalled()
      expect(published).toHaveLength(1)
      expect(published[0].signedOut).toBe(true)
      expect(service.getAll()).toHaveLength(1)
    })

    it('publishes nothing when credentials are present', async () => {
      const { service, published } = buildProbe(async () => null)
      await service.probeSignIn()
      expect(published).toHaveLength(0)
      expect(service.getAll()).toHaveLength(0)
    })

    it('never replaces a snapshot a real fetch produced', async () => {
      const check = vi.fn(async () => signedOut())
      const { service, published } = buildProbe(check)
      await service.refresh('claude')
      await service.probeSignIn()
      expect(check).not.toHaveBeenCalled()
      expect(published).toHaveLength(1)
      expect(published[0].available).toBe(true)
    })

    it('swallows a failing check', async () => {
      const { service, published } = buildProbe(async () => {
        throw new Error('EACCES')
      })
      await expect(service.probeSignIn()).resolves.toBeUndefined()
      expect(published).toHaveLength(0)
    })
  })
})

describe('ProviderUsageService with a usage.readLogin.* switch off', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_790_000_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** The real Claude and Codex fetchers, every CLI run, file read and request spied. */
  function buildReal(initiallyOn: boolean): {
    service: ProviderUsageService
    published: ProviderUsageSnapshot[]
    fetch: ReturnType<typeof vi.fn>
    /** CLI runs per brand: Claude runs two per fetch, Codex one. */
    runs: (brand: 'claude' | 'openai') => number
    reads: () => number
    /** Flip one brand's switch, or every brand's when none is named. */
    setOn: (v: boolean, brand?: AgentBrand) => void
  } {
    const on: Partial<Record<AgentBrand, boolean>> = { claude: initiallyOn, openai: initiallyOn }
    const claudeRun = vi.fn(
      async (argv: readonly string[]): Promise<CliCommandOutcome> => ({
        ok: true,
        stdout: JSON.stringify(
          argv[0] === 'auth'
            ? { loggedIn: true, subscriptionType: 'max', planTier: 'max_5x' }
            : {
                local_command: 'usage',
                num_turns: 0,
                result: 'Current session: 5% used · resets Nov 27, 7:49pm (America/New_York)'
              }
        ),
        stderr: ''
      })
    )
    const codexRun = vi.fn(
      async (): Promise<CliCommandOutcome> => ({
        ok: true,
        stdout: 'Logged in using ChatGPT\n',
        stderr: ''
      })
    )
    const readFile = vi.fn(async (path: string): Promise<string> => {
      throw new Error(`ENOENT ${path}`)
    })
    const listDir = vi.fn(async (): Promise<string[]> => [])
    const stat = vi.fn(async () => ({ mtimeMs: 0, isDirectory: true }))
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }))
    const published: ProviderUsageSnapshot[] = []
    const service = new ProviderUsageService({
      fetchers: [
        createClaudeUsageFetcher({ runCommand: claudeRun }),
        createCodexUsageFetcher({ runCommand: codexRun, readFile, listDir, stat })
      ],
      now: () => Date.now(),
      env: {},
      homeDir: '/home/u',
      platform: 'darwin',
      fetch: fetch as unknown as typeof globalThis.fetch,
      getSecret: () => '',
      publish: (s) => published.push(s),
      log: () => {},
      readCliLogin: (brand) => on[brand] ?? true
    })
    return {
      service,
      published,
      fetch,
      runs: (brand) => (brand === 'claude' ? claudeRun : codexRun).mock.calls.length,
      reads: () => readFile.mock.calls.length + listDir.mock.calls.length + stat.mock.calls.length,
      setOn: (v, brand) => {
        for (const b of brand ? [brand] : (['claude', 'openai'] as const)) on[b] = v
      }
    }
  }

  it('never runs a CLI, reads its files, or sends anything', async () => {
    const { service, published, fetch, runs, reads } = buildReal(false)
    await service.probeSignIn()
    service.recordActivity('claude')
    service.recordActivity('openai')
    service.setBackgroundBrands(['claude', 'openai'])
    const claude = await service.get('claude')
    const openai = await service.refresh('openai')
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)

    expect(runs('claude') + runs('openai')).toBe(0)
    expect(reads()).toBe(0)
    expect(fetch).not.toHaveBeenCalled()
    for (const snap of [claude!, openai]) {
      expect(snap).toMatchObject({ readingOff: true, available: false, error: null })
      expect(snap.signedOut).toBeUndefined()
    }
    expect(published.every((s) => s.readingOff)).toBe(true)
    service.dispose()
  })

  it('turning it off mid-poll stops reading; turning it on fetches again', async () => {
    const { service, published, fetch, runs, reads, setOn } = buildReal(true)
    service.setBackgroundBrands(['claude'])
    await vi.advanceTimersByTimeAsync(0)
    expect(runs('claude')).toBe(2)

    setOn(false)
    service.readCliLoginsChanged()
    expect(published.filter((s) => s.readingOff).map((s) => s.brand)).toEqual(['claude', 'openai'])
    const claudeRunsWhenOff = runs('claude')
    const readsWhenOff = reads()
    service.recordActivity('claude')
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3)
    expect(runs('claude')).toBe(claudeRunsWhenOff)
    expect(reads()).toBe(readsWhenOff)

    setOn(true)
    service.readCliLoginsChanged()
    await vi.advanceTimersByTimeAsync(0)
    // One fetch per brand replaces each off state: Claude's two commands, Codex's one.
    expect(runs('claude')).toBe(claudeRunsWhenOff + 2)
    expect(runs('openai')).toBe(1)
    expect(published.findLast((s) => s.brand === 'claude')?.readingOff).toBeUndefined()
    // Neither fetcher talks to a vendor itself any more (provider terms audit §7 items 5, 6).
    expect(fetch).not.toHaveBeenCalled()
    service.dispose()
  })

  it('turning Claude off leaves Codex reading', async () => {
    const { service, published, runs, setOn } = buildReal(true)
    setOn(false, 'claude')
    service.readCliLoginsChanged()
    service.setBackgroundBrands(['claude', 'openai'])
    await vi.advanceTimersByTimeAsync(0)
    expect(runs('claude')).toBe(0)
    expect(runs('openai')).toBe(1)
    expect(published.findLast((s) => s.brand === 'claude')?.readingOff).toBe(true)
    expect(published.findLast((s) => s.brand === 'openai')?.readingOff).toBeUndefined()
    service.dispose()
  })

  it('leaves brands that read no CLI login alone', async () => {
    const fetch = vi.fn(async () => snapshotFor('claude', Date.now(), 5))
    const service = new ProviderUsageService({
      fetchers: [{ brand: 'claude', fetch }],
      readCliLogin: () => false,
      log: () => {}
    })
    expect(await service.get('claude')).toMatchObject({ available: true })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
