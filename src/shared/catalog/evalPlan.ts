// catalog/evalPlan - the steps of an evaluation, who wins, and what may be removed.
import type { HwfitTaskClass } from '../ollamaHwfit'
import type { ModelTrustState } from '../security/types'
import { formatGiB, planDiskBudget, type DiskPlanInput } from './budget'
import type { EvalBlocked, EvalPlan, EvalScore, EvictionCandidate } from './types'

export const EVAL_MAX_MODELS = 6
export const EVAL_RUNS = 3
/** What makes a correct model the best one: speed, size, or the smallest of the fast ones. */
export const EVAL_BEST_BY = ['speed', 'balanced', 'size'] as const
export type EvalBestBy = (typeof EVAL_BEST_BY)[number]
/** How fast a model must be to count as fast for Balanced, as a share of the fastest. */
export const BALANCED_SPEED_SHARE = 0.8
const TASK_CLASSES: readonly HwfitTaskClass[] = ['chat', 'codingAgent', 'delegate']

export interface EvalPlanInput {
  candidates: string[]
  installed: Array<{ name: string; size: number }>
  stateOf: (model: string) => ModelTrustState
  /** Models the user may download for this evaluation. Without a size, one can't be planned. */
  downloads?: Array<{ model: string; sizeBytes?: number }>
  /** The disk before the first step. Absent on another machine without a budget. */
  disk?: Omit<DiskPlanInput, 'candidateBytes' | 'evictable'>
  /** Models that may be deleted during the run once they have lost. */
  evictable?: string[]
}

/** Installed models first, as they need no room, then downloads from big to small. */
export function planEvaluationCycle(input: EvalPlanInput): EvalPlan {
  const run: EvalPlan['run'] = []
  const pulls: EvalPlan['run'] = []
  const skipped: EvalPlan['skipped'] = []
  let blocked: EvalBlocked | undefined
  const sizes = new Map(input.installed.map((m) => [m.name, m.size]))
  const downloads = new Map(input.downloads?.map((d) => [d.model, d]))
  for (const model of new Set(input.candidates)) {
    const size = sizes.get(model)
    const state = input.stateOf(model)
    const download = size === undefined ? downloads.get(model) : undefined
    if (size === undefined && !download) skipped.push({ model, reason: 'Not installed.' })
    else if (state === 'quarantined' && !download) {
      skipped.push({ model, reason: 'Quarantined until you review it.' })
    } else if (state === 'blocked' || state === 'unreadable') {
      skipped.push({ model, reason: 'Kleron refuses to load it.' })
    } else if (run.length + pulls.length >= EVAL_MAX_MODELS) {
      skipped.push({ model, reason: `Only ${EVAL_MAX_MODELS} models run at once.` })
    } else if (size !== undefined) run.push({ model, sizeBytes: size })
    else if (download?.sizeBytes) pulls.push({ model, sizeBytes: download.sizeBytes })
    else {
      const reason = `Kleron doesn't know how big ${model} is, so it can't plan room for it.`
      blocked ??= { model, code: 'SIZE_UNKNOWN', reason }
    }
  }
  pulls.sort((a, b) => b.sizeBytes - a.sizeBytes)
  const room = planRoom(run, pulls, input)
  return { ...room, run: [...run, ...pulls], skipped, ...(blocked && { blocked }) }
}

/**
 * Walks the plan step by step. A removal counts only for what it has to free, and one model always
 * stays, because nothing loses until something has won. More may win; the run then skips a download.
 */
function planRoom(
  run: EvalPlan['run'],
  pulls: EvalPlan['run'],
  { disk, evictable = [] }: EvalPlanInput
): Omit<EvalPlan, 'run' | 'skipped'> {
  const mayGo = new Set(evictable)
  const steps: EvalPlan['steps'] = run.map((m) => ({ kind: 'evaluate' as const, ...m }))
  const done = [...run]
  let used = disk?.managedBytes ?? 0
  let free = disk?.freeBytes
  let peakBytes = used
  let freed = 0
  let blocked: EvalBlocked | undefined
  for (const pull of pulls) {
    const { model, sizeBytes } = pull
    if (disk) {
      const verdict = planDiskBudget({
        ...disk,
        managedBytes: used,
        ...(free !== undefined && { freeBytes: free }),
        candidateBytes: sizeBytes,
        evictable: []
      })
      if (!verdict.ok) {
        const { code = 'OVER_BUDGET', reason, shortfallBytes: need } = verdict
        const losers = done.filter((m) => mayGo.has(m.model))
        const stays = losers.length === done.length ? smallest(losers) : 0
        const short = need === undefined ? undefined : freed + need - (total(losers) - stays)
        if (need === undefined || short === undefined || short > 0) {
          blocked = {
            model,
            code,
            reason: `${model}: ${reason}${short ? ` Make room for ${formatGiB(short)} more.` : ''}`,
            ...(short !== undefined && { shortfallBytes: short })
          }
          break
        }
        steps.push({
          kind: 'evict-interleave',
          from: losers.map((m) => m.model),
          freeBytes: need
        })
        freed += need
        used -= need
        if (free !== undefined) free += need
      }
    }
    used += sizeBytes
    if (free !== undefined) free -= sizeBytes
    peakBytes = Math.max(peakBytes, used)
    steps.push({ kind: 'pull', ...pull }, { kind: 'evaluate', ...pull })
    done.push(pull)
  }
  const budgetBytes = disk && disk.budgetMiB > 0 ? disk.budgetMiB * 1024 * 1024 : undefined
  return {
    steps,
    downloadBytes: total(pulls),
    peakBytes,
    ...(budgetBytes !== undefined && { budgetBytes }),
    ...(blocked && { blocked })
  }
}

const total = (models: EvalPlan['run']): number => models.reduce((sum, m) => sum + m.sizeBytes, 0)
const smallest = (models: EvalPlan['run']): number =>
  models.length === 0 ? 0 : Math.min(...models.map((m) => m.sizeBytes))

export function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const speed = (s: EvalScore): number => s.medianTps ?? 0
const bySpeed = (a: EvalScore, b: EvalScore): number =>
  speed(b) - speed(a) || a.sizeBytes - b.sizeBytes
const bySize = (a: EvalScore, b: EvalScore): number =>
  a.sizeBytes - b.sizeBytes || speed(b) - speed(a)

const nearFastest = (scores: EvalScore[]): EvalScore[] => {
  const floor = Math.max(...scores.map(speed)) * BALANCED_SPEED_SHARE
  return scores.filter((s) => speed(s) >= floor)
}

function sortBy(scores: EvalScore[], bestBy: EvalBestBy): EvalScore[] {
  if (bestBy === 'size') return [...scores].sort(bySize)
  const fast = [...scores].sort(bySpeed)
  if (bestBy !== 'balanced') return fast
  const near = nearFastest(scores).sort(bySize)
  return [...near, ...fast.filter((s) => !near.includes(s))]
}

/** Models that finished and passed every run in a class, best first. Flagged ones come last. */
export function rankModels(
  scores: EvalScore[],
  taskClass: HwfitTaskClass,
  bestBy: EvalBestBy
): EvalScore[] {
  const eligible = scores.filter(
    (s) =>
      s.taskClass === taskClass &&
      s.medianTps !== undefined &&
      s.runs === EVAL_RUNS &&
      s.passed === EVAL_RUNS
  )
  return [false, true].flatMap((flagged) =>
    sortBy(
      eligible.filter((s) => s.flagged === flagged),
      bestBy
    )
  )
}

export function pickWinners(
  scores: EvalScore[],
  bestBy: EvalBestBy
): Partial<Record<HwfitTaskClass, string>> {
  return Object.fromEntries(
    TASK_CLASSES.flatMap((id) => {
      const best = rankModels(scores, id, bestBy)[0]
      return best ? [[id, best.model]] : []
    })
  )
}

/**
 * Models that win now, or could once more are measured. A faster arrival raises the bar for
 * Balanced, which can drop its winner and bring back a bigger model that had lost.
 */
export function stillInRunning(scores: EvalScore[], bestBy: EvalBestBy): Set<string> {
  const running = new Set<string>()
  for (const taskClass of TASK_CLASSES) {
    const ranked = rankModels(scores, taskClass, bestBy)
    if (bestBy !== 'balanced') {
      if (ranked[0]) running.add(ranked[0].model)
      continue
    }
    const peers = ranked.filter((s) => s.flagged === ranked[0].flagged)
    let fastest = 0
    for (const s of nearFastest(peers).sort(bySize)) {
      if (speed(s) <= fastest) continue
      fastest = speed(s)
      running.add(s.model)
    }
  }
  return running
}

/** Models Kleron pulled that finished every class and won none. Nothing else is ever proposed. */
export function proposeEvictions(
  scores: EvalScore[],
  winners: Iterable<string>,
  isManaged: (model: string) => boolean
): EvictionCandidate[] {
  const kept = new Set(winners)
  if (kept.size === 0) return []
  const proposals = new Map<string, EvictionCandidate>()
  for (const { model, sizeBytes } of scores) {
    const finished = new Set(
      scores.filter((s) => s.model === model && s.runs === EVAL_RUNS).map((s) => s.taskClass)
    )
    if (kept.has(model) || !isManaged(model) || finished.size < TASK_CLASSES.length) continue
    proposals.set(model, { model, sizeBytes })
  }
  return [...proposals.values()]
}

/** How far real speed is from the estimate on this machine; undefined until there is a pair. */
export function calibrationFactor(
  pairs: Array<{ measured: number; estimated: number }>
): number | undefined {
  const factor = median(
    pairs.filter((p) => p.measured > 0 && p.estimated > 0).map((p) => p.measured / p.estimated)
  )
  return factor === undefined ? undefined : Math.min(3, Math.max(0.05, factor))
}
