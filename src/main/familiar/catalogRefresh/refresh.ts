// familiar/catalogRefresh/refresh.ts — the weekly refresh of Kleron's own model
// catalog (WS31-22, spec-familiar §12 P2, D9). A host-level schedule source,
// not a per-project template, and deterministic: no agent. It reads the
// catalogs Kleron already fetches (the reader is electron-bound and injected),
// diffs them against the last stored snapshot (`diff.ts`), flags OpenAI models
// a provider lists that `modelCapabilities.ts` lacks, and tells you when a
// model a routing profile, directive or card relies on is retired or repriced by
// 20% or more. It never edits settings, profiles, accesses or directives (`config` is
// `never`). Electron-free.

import { getOpenAIModelCapability } from '../../../shared/modelCapabilities'
import type { FamiliarNotice } from '../../../shared/familiar/types'
import { systemTimeZone, nextWallSlot } from '../../../shared/familiar/wallClock'
import type { BriefContributor } from '../brief'
import type { ScheduleSource } from '../scheduler'
import type { FamiliarStore } from '../store'
import {
  diffCatalogs,
  mergeSnapshot,
  type CatalogChange,
  type CatalogSnapshot,
  type SnapshotModel
} from './diff'

/** The refresh's schedule source id (`schedule_state.source_id`). */
export const CATALOG_SOURCE_ID = 'catalog'

/** The brief section it contributes. */
export const CATALOG_CONTRIBUTOR_ID = 'catalog'

/** Weekly, Monday 07:30 local: before the default 08:00 brief, so the brief has it. */
const CADENCE = { weekdays: [1] as const, times: ['07:30'] }

/** A price move this large on a model you use raises a notice. */
export const PRICE_NOTICE_RATIO = 0.2

/** Lines per list in the brief; the rest are counted. */
const BRIEF_LIST_MAX = 12

/** A model a provider lists that Kleron's static capability table lacks. */
export interface CatalogGap {
  source: string
  id: string
  label: string
}

/** What one refresh found, against the refresh before it. */
export interface CatalogReport {
  changes: CatalogChange[]
  /** Static gaps the last refresh didn't have. */
  newGaps: CatalogGap[]
  /** Sources that failed this time; their last good read was kept. */
  errors: { source: string; error: string }[]
}

/** One stored refresh (`catalog_refreshes`). */
export interface CatalogRefreshRecord {
  takenAt: number
  snapshot: CatalogSnapshot
  /** Every static gap in this snapshot. */
  gaps: CatalogGap[]
  report: CatalogReport
}

/** Where a model id is in use: `openrouter:anthropic/claude-haiku-5.5` in "routing profile Default". */
export interface ModelUsage {
  /** `<brand>:<model>`, as delegate ladders and card agents name it. */
  id: string
  where: string
}

export interface CatalogRefreshDeps {
  store: Pick<FamiliarStore, 'getLatestCatalogRefresh' | 'saveCatalogRefresh'>
  /** Read every catalog fresh. A source with no key or CLI is left out, not failed. */
  read(): Promise<CatalogSnapshot>
  /** Where models are used now: routing profiles, directives' profiles, cards' preferred agents. */
  usage(): ModelUsage[]
  alert?(notice: FamiliarNotice): void
  now?(): number
}

/**
 * Whether Kleron's static table knows a provider's model: true or false for an
 * OpenAI model on a gateway (`openai/gpt-…`), null for anything the table
 * doesn't cover (it's OpenAI-only) or a CLI brand that can't be checked.
 */
export function knownStatically(source: string, id: string): boolean | null {
  if (source !== 'openrouter' && source !== 'vercel-gateway') return null
  if (!id.startsWith('openai/')) return null
  return getOpenAIModelCapability(id) !== undefined
}

export function staticGaps(snapshot: CatalogSnapshot): CatalogGap[] {
  const gaps: CatalogGap[] = []
  for (const s of snapshot.sources) {
    if (!s.ok) continue
    for (const m of s.models) {
      if (knownStatically(s.source, m.id) === false) {
        gaps.push({ source: s.source, id: m.id, label: m.label })
      }
    }
  }
  return gaps
}

const gapKey = (g: CatalogGap): string => `${g.source}:${g.id}`

/** Read, diff against the last refresh, store, and raise a notice for models you use. */
export async function refreshCatalogs(deps: CatalogRefreshDeps): Promise<CatalogRefreshRecord> {
  const read = await deps.read()
  const prior = deps.store.getLatestCatalogRefresh()
  const snapshot = mergeSnapshot(prior?.snapshot ?? null, read)
  const gaps = staticGaps(snapshot)
  const known = new Set((prior?.gaps ?? []).map(gapKey))
  const record: CatalogRefreshRecord = {
    takenAt: (deps.now ?? Date.now)(),
    snapshot,
    gaps,
    report: {
      changes: diffCatalogs(prior?.snapshot ?? null, snapshot),
      // The first refresh is the baseline for gaps too.
      newGaps: prior ? gaps.filter((g) => !known.has(gapKey(g))) : [],
      errors: read.sources.flatMap((s) => (s.ok ? [] : [{ source: s.source, error: s.error }]))
    }
  }
  deps.store.saveCatalogRefresh(record)
  const notice = usageNotice(record.report.changes, deps.usage())
  if (notice) deps.alert?.(notice)
  return record
}

/** The changes that hit a model in use: retired, or repriced by 20% or more. */
export function usedChanges(
  changes: CatalogChange[],
  usage: ModelUsage[]
): { change: CatalogChange; id: string; where: string[] }[] {
  const byId = new Map<string, string[]>()
  for (const u of usage) byId.set(u.id, [...(byId.get(u.id) ?? []), u.where])
  const out: { change: CatalogChange; id: string; where: string[] }[] = []
  for (const change of changes) {
    const model = change.kind === 'added' || change.kind === 'removed' ? change.model.id : change.id
    const id = `${change.source}:${model}`
    const where = byId.get(id)
    if (!where) continue
    if (
      change.kind === 'removed' ||
      (change.kind === 'price' && change.ratio >= PRICE_NOTICE_RATIO)
    ) {
      out.push({ change, id, where: [...new Set(where)] })
    }
  }
  return out
}

/** One `report` notice for every model in use that was retired or repriced. */
export function usageNotice(changes: CatalogChange[], usage: ModelUsage[]): FamiliarNotice | null {
  const hits = usedChanges(changes, usage)
  if (!hits.length) return null
  const lines = hits.map(({ change, id, where }) => {
    const what = change.kind === 'removed' ? 'was retired' : `moved price ${pct(change)}`
    return `${id} ${what} (${where.join(', ')})`
  })
  return {
    kind: 'report',
    title: hits.length === 1 ? 'A model you use changed' : `${hits.length} models you use changed`,
    body: `${lines.join('; ')}. Nothing was changed for you: update the profile or card yourself.`
  }
}

function pct(change: CatalogChange): string {
  if (change.kind !== 'price') return ''
  if (!Number.isFinite(change.ratio)) return 'from free to paid'
  const up =
    change.after.promptPerM + change.after.completionPerM >=
    change.before.promptPerM + change.before.completionPerM
  return `${up ? 'up' : 'down'} ${Math.round(change.ratio * 100)}%`
}

// ── The schedule (§5.4) ──────────────────────────────────────────────────────

/** The weekly host-level source. A missed refresh catches up once, on its own (Q2). */
export function catalogScheduleSource(opts: {
  enabled: () => boolean
  fire: (catchUp: boolean, slot: Date) => void
  timezone?: () => string
}): ScheduleSource {
  return {
    id: CATALOG_SOURCE_ID,
    label: 'Model catalog refresh',
    kind: 'catalog',
    nextDue(after) {
      const at = nextWallSlot(
        { timezone: (opts.timezone ?? systemTimeZone)(), ...CADENCE },
        after.getTime()
      )
      return at === null ? null : new Date(at)
    },
    async fire(slot, { catchUp }) {
      opts.fire(catchUp, slot)
    },
    active: () => opts.enabled()
  }
}

// ── The brief (WS31-19 contributor) ──────────────────────────────────────────

/** What the refreshes in the brief's window found. Nothing when nothing changed. */
export function catalogBriefContributor(deps: {
  store: Pick<FamiliarStore, 'listCatalogRefreshes'>
  usage: () => ModelUsage[]
}): BriefContributor {
  return {
    id: CATALOG_CONTRIBUTOR_ID,
    sections(window) {
      const reports = deps.store
        .listCatalogRefreshes(window.since, window.until)
        .map((r) => r.report)
      const changes = reports.flatMap((r) => r.changes)
      const gaps = reports.flatMap((r) => r.newGaps)
      const errors = reports.at(-1)?.errors ?? []
      if (!changes.length && !gaps.length) return []
      const markdown = renderCatalogReport(changes, gaps, errors, deps.usage())
      return [{ title: 'Model catalog', markdown }]
    }
  }
}

export function renderCatalogReport(
  changes: CatalogChange[],
  gaps: CatalogGap[],
  errors: CatalogReport['errors'],
  usage: ModelUsage[]
): string {
  const used = new Set(usedChanges(changes, usage).map((h) => h.change))
  const name = (m: Pick<SnapshotModel, 'id' | 'label'>): string =>
    m.label && m.label !== m.id ? `${m.label} (\`${m.id}\`)` : `\`${m.id}\``
  const mark = (c: CatalogChange): string => (used.has(c) ? ' **(in use)**' : '')
  const blocks: string[] = []
  const of = (kind: CatalogChange['kind']): CatalogChange[] =>
    changes.filter((c) => c.kind === kind)
  const block = (
    title: string,
    items: CatalogChange[],
    line: (c: CatalogChange) => string
  ): void => {
    if (items.length) blocks.push(list(title, items.map(line)))
  }
  block('Retired', of('removed'), (c) => `- ${c.source}: ${name(modelOf(c))}${mark(c)}`)
  block('Repriced', of('price'), (c) =>
    c.kind === 'price'
      ? `- ${c.source}: ${name(c)} ${rate(c.before)} → ${rate(c.after)} per M tokens${mark(c)}`
      : ''
  )
  block('Context window', of('context'), (c) =>
    c.kind === 'context' ? `- ${c.source}: ${name(c)} ${tokens(c.before)} → ${tokens(c.after)}` : ''
  )
  block('New', of('added'), (c) => `- ${c.source}: ${name(modelOf(c))}`)
  if (gaps.length) {
    blocks.push(
      list(
        "Not in Kleron's capability table",
        gaps.map((g) => `- ${g.source}: ${name(g)}`)
      )
    )
  }
  if (errors.length) {
    blocks.push(
      `Couldn't read ${errors.map((e) => e.source).join(', ')} this time; their last good list was kept.`
    )
  }
  return blocks.join('\n\n')
}

function modelOf(c: CatalogChange): Pick<SnapshotModel, 'id' | 'label'> {
  return c.kind === 'added' || c.kind === 'removed' ? c.model : { id: c.id, label: c.label }
}

function list(title: string, lines: string[]): string {
  const shown = lines.slice(0, BRIEF_LIST_MAX)
  if (lines.length > BRIEF_LIST_MAX) shown.push(`- …and ${lines.length - BRIEF_LIST_MAX} more`)
  return `**${title}**\n\n${shown.join('\n')}`
}

function rate(r: { promptPerM: number; completionPerM: number }): string {
  return `$${trim(r.promptPerM)} / $${trim(r.completionPerM)}`
}

function trim(n: number): string {
  return Number(n.toFixed(4)).toString()
}

function tokens(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
}
