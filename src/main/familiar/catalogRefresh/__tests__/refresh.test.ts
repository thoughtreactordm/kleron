import { afterEach, describe, expect, it } from 'vitest'
import type { FamiliarNotice } from '../../../../shared/familiar/types'
import { openStore } from '../../__tests__/storeHarness'
import { CATALOG_REFRESH_CAP, type FamiliarStore } from '../../store'
import type { CatalogSnapshot, SourceSnapshot } from '../diff'
import {
  catalogBriefContributor,
  catalogScheduleSource,
  knownStatically,
  refreshCatalogs,
  type CatalogRefreshRecord,
  type ModelUsage
} from '../refresh'
import type { BriefSection } from '../../brief'

const closers: (() => void)[] = []
afterEach(() => {
  while (closers.length) closers.pop()!()
})

function store(): FamiliarStore {
  const { db, store } = openStore()
  closers.push(() => db.close())
  return store
}

/** A recorded-looking week: two gateway models, a GPT the static table knows, Kiro with no prices. */
const WEEK1: SourceSnapshot[] = [
  {
    source: 'openrouter',
    ok: true,
    models: [
      {
        id: 'anthropic/claude-haiku-5.5',
        label: 'Claude Haiku 5.5',
        promptPerM: 1,
        completionPerM: 5,
        contextLength: 200_000
      },
      {
        id: 'qwen/qwen3-coder',
        label: 'Qwen3 Coder',
        promptPerM: 0.2,
        completionPerM: 0.8,
        contextLength: 262_144
      },
      { id: 'openai/gpt-5.6-sol', label: 'GPT 5.6 Sol', promptPerM: 2, completionPerM: 8 }
    ]
  },
  {
    source: 'kiro',
    ok: true,
    models: [
      { id: 'auto', label: 'Auto' },
      { id: 'claude-sonnet-4.5', label: 'Sonnet 4.5' }
    ]
  }
]

/** The next week: qwen retired, haiku up 25%, a new GPT the static table lacks, Kiro gone signed-out. */
const WEEK2: SourceSnapshot[] = [
  {
    source: 'openrouter',
    ok: true,
    models: [
      {
        id: 'anthropic/claude-haiku-5.5',
        label: 'Claude Haiku 5.5',
        promptPerM: 1.25,
        completionPerM: 6.25,
        contextLength: 200_000
      },
      { id: 'openai/gpt-5.6-sol', label: 'GPT 5.6 Sol', promptPerM: 2, completionPerM: 8 },
      { id: 'openai/gpt-7-nova', label: 'GPT 7 Nova', promptPerM: 3, completionPerM: 12 }
    ]
  },
  { source: 'kiro', ok: false, error: 'signed out' }
]

interface Rig {
  s: FamiliarStore
  alerts: FamiliarNotice[]
  run(): Promise<CatalogRefreshRecord>
  brief(since: number, until: number): Promise<BriefSection[]>
}

function rig(weeks: SourceSnapshot[][], usage: ModelUsage[] = []): Rig {
  const s = store()
  const alerts: FamiliarNotice[] = []
  let week = 0
  let now = 1_000
  const run = async (): Promise<CatalogRefreshRecord> => {
    now += 7 * 86_400_000
    const sources = weeks[Math.min(week++, weeks.length - 1)]
    return refreshCatalogs({
      store: s,
      read: async (): Promise<CatalogSnapshot> => ({ takenAt: now, sources }),
      usage: () => usage,
      alert: (n) => alerts.push(n),
      now: () => now
    })
  }
  const brief = async (since: number, until: number): Promise<BriefSection[]> =>
    catalogBriefContributor({ store: s, usage: () => usage }).sections({ since, until, day: 'd' })
  return { s, alerts, run, brief }
}

describe('model catalog refresh', () => {
  it('takes the first refresh as the baseline', async () => {
    const { run, alerts, brief } = rig([WEEK1])
    const first = await run()
    expect(first.report).toEqual({ changes: [], newGaps: [], errors: [] })
    expect(alerts).toEqual([])
    expect(await brief(0, Infinity)).toEqual([])
  })

  it('reports retired, repriced and new models, and new static gaps, in the brief', async () => {
    const { run, brief } = rig([WEEK1, WEEK2])
    const first = await run()
    const second = await run()
    expect(second.report.changes.map((c) => `${c.kind} ${c.source}`)).toEqual([
      'added openrouter',
      'removed openrouter',
      'price openrouter'
    ])
    expect(second.report.newGaps).toEqual([
      { source: 'openrouter', id: 'openai/gpt-7-nova', label: 'GPT 7 Nova' }
    ])
    // Kiro failed: reported, and its last good list kept rather than read as all retired.
    expect(second.report.errors).toEqual([{ source: 'kiro', error: 'signed out' }])
    expect(second.snapshot.sources.find((x) => x.source === 'kiro')).toEqual(WEEK1[1])

    const [section] = await brief(first.takenAt, second.takenAt)
    expect(section.title).toBe('Model catalog')
    expect(section.markdown).toContain(
      '**Retired**\n\n- openrouter: Qwen3 Coder (`qwen/qwen3-coder`)'
    )
    expect(section.markdown).toContain('$1 / $5 → $1.25 / $6.25 per M tokens')
    expect(section.markdown).toContain("**Not in Kleron's capability table**")
    expect(section.markdown).toContain("Couldn't read kiro this time")
  })

  it('adds nothing to the brief when a second run sees no upstream change', async () => {
    const { run, brief, alerts } = rig([WEEK1, WEEK1, WEEK1])
    await run()
    const second = await run()
    const third = await run()
    expect(third.report).toEqual({ changes: [], newGaps: [], errors: [] })
    expect(await brief(second.takenAt, third.takenAt)).toEqual([])
    expect(alerts).toEqual([])
  })

  it('raises a notice when a model a routing profile uses is retired or repriced 20%+', async () => {
    const usage: ModelUsage[] = [
      { id: 'openrouter:qwen/qwen3-coder', where: 'routing profile "Default"' },
      { id: 'openrouter:qwen/qwen3-coder', where: 'directive "Kleron"' },
      { id: 'openrouter:anthropic/claude-haiku-5.5', where: 'card "Fix flake"' },
      { id: 'openrouter:openai/gpt-5.6-sol', where: 'routing profile "Default"' }
    ]
    const { run, alerts, brief } = rig([WEEK1, WEEK2], usage)
    await run()
    const second = await run()
    expect(alerts).toHaveLength(1)
    expect(alerts[0].kind).toBe('report')
    expect(alerts[0].title).toBe('2 models you use changed')
    expect(alerts[0].body).toContain(
      'openrouter:qwen/qwen3-coder was retired (routing profile "Default", directive "Kleron")'
    )
    expect(alerts[0].body).toContain('openrouter:anthropic/claude-haiku-5.5 moved price up 25%')
    expect(alerts[0].body).toContain('Nothing was changed for you')
    const [section] = await brief(0, second.takenAt)
    expect(section.markdown).toContain('Qwen3 Coder (`qwen/qwen3-coder`) **(in use)**')
  })

  it("doesn't raise a notice for a small price move", async () => {
    const nudged: SourceSnapshot[] = [
      {
        ...WEEK1[0],
        models: (WEEK1[0] as Extract<SourceSnapshot, { ok: true }>).models.map((m) =>
          m.id === 'qwen/qwen3-coder' ? { ...m, promptPerM: 0.22 } : m
        )
      } as SourceSnapshot,
      WEEK1[1]
    ]
    const { run, alerts } = rig(
      [WEEK1, nudged],
      [{ id: 'openrouter:qwen/qwen3-coder', where: 'x' }]
    )
    await run()
    const second = await run()
    expect(second.report.changes.map((c) => c.kind)).toEqual(['price'])
    expect(alerts).toEqual([])
  })

  it('keeps only the newest refreshes', async () => {
    const { run, s } = rig([WEEK1])
    for (let i = 0; i < CATALOG_REFRESH_CAP + 3; i++) await run()
    expect(s.listCatalogRefreshes(0, Infinity)).toHaveLength(CATALOG_REFRESH_CAP)
  })

  it('checks static gaps only for OpenAI models on a gateway', () => {
    expect(knownStatically('openrouter', 'openai/gpt-5.6-sol')).toBe(true)
    expect(knownStatically('vercel-gateway', 'openai/gpt-7-nova')).toBe(false)
    expect(knownStatically('openrouter', 'qwen/qwen3-coder')).toBeNull()
    expect(knownStatically('kiro', 'auto')).toBeNull()
  })

  it('schedules weekly on Monday at 07:30, while the setting is on', () => {
    let on = true
    const source = catalogScheduleSource({
      enabled: () => on,
      fire: () => {},
      timezone: () => 'UTC'
    })
    // Sunday 2026-10-25 12:00 UTC → Monday 07:30 UTC.
    expect(source.nextDue(new Date(Date.UTC(2026, 9, 25, 12)))).toEqual(
      new Date(Date.UTC(2026, 9, 26, 7, 30))
    )
    expect(source.active!()).toBe(true)
    on = false
    expect(source.active!()).toBe(false)
  })
})
