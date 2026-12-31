// ollamaEvalCycle - measures models one at a time, then picks winners per kind of work.
// It downloads and deletes only what the user agreed to, and re-checks the disk before each download.
import {
  calibrationFactor,
  EVAL_RUNS,
  median,
  pickWinners,
  planEvaluationCycle,
  proposeEvictions,
  stillInRunning,
  type EvalBestBy,
  type EvalPlanInput
} from '@shared/catalog/evalPlan'
import { modelKey } from '@shared/catalog/modelName'
import { activeShare, scoreEntry } from '@shared/catalog/score'
import type {
  DiskVerdict,
  EvalChoices,
  EvalPhase,
  EvalPlan,
  EvalProgress,
  EvalResult,
  EvalScore
} from '@shared/catalog/types'
import { serializeError } from '@shared/diagnostics'
import { verdictAbResult, type AbResult, type HwfitMachine } from '@shared/ollamaHwfit'
import { recordDiagnostic } from '../diagnostics/record'
import type { AbRunOptions, runOllamaAbTest } from './ollamaAbRunner'
import type { OllamaCatalogStore } from './OllamaCatalogStore'
import { EVAL_NUM_CTX, EVAL_NUM_PREDICT, EVAL_TASKS, EVAL_TIMEOUT_MS } from './ollamaEvalBattery'
import { ollamaLedger, type DaemonModel } from './OllamaLedgerService'
import { assertModelEvaluable, trustStateOf, type DeleteConsent } from './ollamaPolicy'

/** What a run needs to download models. Without it only installed models are measured. */
export interface EvalDownloads {
  /** The size Kleron lists for a model; undefined when it lists none. */
  sizeOf(model: string): number | undefined
  /** Undefined when Ollama runs on another machine and no budget is set. */
  disk(models: DaemonModel[]): Promise<EvalPlanInput['disk']>
  room(models: DaemonModel[], model: string, sizeBytes: number): Promise<DiskVerdict>
  /** Why the download would be refused for anything but space. */
  refusal(model: string): Promise<string | undefined>
  pull(model: string, signal: AbortSignal, onFraction: (n: number) => void): Promise<void>
}

export interface EvalCycleDeps {
  baseUrl: string
  models(): Promise<DaemonModel[]>
  machine(): Promise<HwfitMachine>
  daemonVersion(): Promise<string | null>
  factsFor: AbRunOptions['factsFor']
  runAb: typeof runOllamaAbTest
  deleteModel(model: string, consent: DeleteConsent): Promise<void>
  autoEvict(): boolean
  bestBy(): EvalBestBy
  store: Pick<OllamaCatalogStore, 'calibration' | 'saveCalibration' | 'entries'>
  now(): string
  downloads?: EvalDownloads
}

export interface EvalCycleInput extends EvalChoices {
  runId: string
  signal: AbortSignal
  onProgress(p: EvalProgress): void
}

/** A long answer can hit the output cap after it said the right thing, but an empty one is wrong. */
function isCorrect({ verdict, output, toolCalls }: AbResult, expectText?: string): boolean {
  if (verdict !== 'capped') return verdict === 'pass'
  return verdictAbResult({ content: output, toolCalls, expectText }) === 'pass'
}

function scoreModel(model: string, sizeBytes: number, results: AbResult[]): EvalScore[] {
  const flagged = (ollamaLedger.get(model)?.flags.length ?? 0) > 0
  return EVAL_TASKS.map(({ id, expectText }) => {
    // A run Ollama couldn't finish says nothing about the model, so it never counts against it.
    const mine = results.filter((r) => r.taskId === id && r.verdict !== 'error')
    const medianTps = median(mine.flatMap((r) => (r.genTps && r.genTps > 0 ? [r.genTps] : [])))
    return {
      model,
      taskClass: id,
      ...(medianTps !== undefined && { medianTps }),
      passed: mine.filter((r) => isCorrect(r, expectText)).length,
      runs: mine.length,
      sizeBytes,
      flagged
    }
  })
}

/** Only complete measurements count, and the factor always compares against the raw estimate. */
function saveSpeeds(
  scores: EvalScore[],
  digests: Map<string, string | undefined>,
  machine: HwfitMachine,
  engineVersion: string | null,
  deps: EvalCycleDeps
): void {
  const speeds = { ...deps.store.calibration().speeds }
  const entries = deps.store.entries()
  const pairs: Array<{ measured: number; estimated: number }> = []
  for (const model of new Set(scores.map((s) => s.model))) {
    const mine = scores.filter((s) => s.model === model)
    const tps = median(mine.flatMap((s) => (s.medianTps !== undefined ? [s.medianTps] : [])))
    if (tps === undefined || mine.some((s) => s.runs < EVAL_RUNS)) continue
    const digest = digests.get(model)
    speeds[modelKey(model)] = {
      tps: Math.round(tps * 10) / 10,
      runs: mine.reduce((sum, s) => sum + s.runs, 0),
      ctx: EVAL_NUM_CTX,
      ...(digest !== undefined && { digest }),
      measuredAt: deps.now(),
      ...(engineVersion && { engineVersion })
    }
    const entry = entries.find((e) => modelKey(e.id) === modelKey(model))
    const scored = { ...activeShare(entry), sizeBytes: mine[0].sizeBytes }
    const estimate = scoreEntry(scored, machine, { numCtx: EVAL_NUM_CTX })
    if (estimate.estimatedTps) pairs.push({ measured: tps, estimated: estimate.estimatedTps.value })
  }
  const factor = calibrationFactor(pairs) ?? deps.store.calibration().factor
  deps.store.saveCalibration({ speeds, ...(factor !== undefined && { factor }) })
}

/** The same plan for the preview and for the run, so the user agrees to what will happen. */
export async function planEvalCycle(
  { candidates, agreedEvictions, agreedPulls = [] }: EvalChoices,
  deps: Pick<EvalCycleDeps, 'models' | 'autoEvict' | 'downloads'>
): Promise<{ plan: EvalPlan; installed: DaemonModel[] }> {
  const installed = await deps.models()
  const missing = agreedPulls.filter(
    (m) => !installed.some((i) => modelKey(i.name) === modelKey(m))
  )
  const { downloads } = deps
  const mayGo = agreedEvictions.filter((m) => missing.includes(m) || ollamaLedger.isManaged(m))
  const disk = missing.length > 0 ? await downloads?.disk(installed) : undefined
  const plan = planEvaluationCycle({
    candidates,
    installed,
    stateOf: trustStateOf,
    evictable: deps.autoEvict() ? mayGo : [],
    ...(downloads && {
      downloads: missing.map((model) => ({ model, sizeBytes: downloads.sizeOf(model) }))
    }),
    ...(disk && { disk })
  })
  for (const step of plan.steps) {
    if (step.kind !== 'pull' || !downloads) continue
    const reason = await downloads.refusal(step.model)
    if (reason) {
      return {
        plan: { ...plan, blocked: { model: step.model, code: 'PULL_REFUSED', reason } },
        installed
      }
    }
  }
  return { plan, installed }
}

export async function runEvalCycle(
  input: EvalCycleInput,
  deps: EvalCycleDeps
): Promise<EvalResult> {
  const { plan, installed } = await planEvalCycle(input, deps)
  if (plan.blocked) throw new Error(plan.blocked.reason)
  const machine = await deps.machine()
  const total = plan.run.length
  // Read once, so nothing is deleted by a rule that changed after the user agreed.
  const bestBy = deps.bestBy()
  const digests = new Map(installed.map((m) => [m.name, m.digest]))
  const scores: EvalScore[] = []
  const evicted: string[] = []
  let done = 0
  const report = (phase: EvalPhase, model?: string, fraction?: number): void =>
    input.onProgress({
      runId: input.runId,
      phase,
      done,
      total,
      ...(model && { model }),
      ...(fraction !== undefined && { fraction })
    })

  const evict = async (model: string): Promise<boolean> => {
    try {
      await deps.deleteModel(model, { reason: 'evaluation', agreed: true })
    } catch (err) {
      warn('could not remove a losing model', err, input.runId)
      return false
    }
    evicted.push(model)
    report('evicted', model)
    return true
  }
  const losers = (): ReturnType<typeof proposeEvictions> =>
    proposeEvictions(scores, Object.values(pickWinners(scores, bestBy)), (m) =>
      ollamaLedger.isManaged(m)
    ).filter((m) => !evicted.includes(m.model))
  const removable = (): ReturnType<typeof proposeEvictions> =>
    deps.autoEvict() ? losers().filter((m) => input.agreedEvictions.includes(m.model)) : []

  /** Says why there is no room, after removing agreed losers if that is enough to make some. */
  const noRoomFor = async (model: string, sizeBytes: number): Promise<string | undefined> => {
    const check = async (): Promise<DiskVerdict | undefined> =>
      deps.downloads?.room(await deps.models(), model, sizeBytes)
    const verdict = await check()
    if (!verdict || verdict.ok) return undefined
    const need = verdict.shortfallBytes ?? Infinity
    const running = stillInRunning(scores, bestBy)
    const bySize = removable()
      .filter((m) => !running.has(m.model))
      .sort((a, b) => b.sizeBytes - a.sizeBytes)
    if (bySize.reduce((sum, m) => sum + m.sizeBytes, 0) < need) return verdict.reason
    let freed = 0
    for (const loser of bySize) {
      if (freed >= need || input.signal.aborted) break
      if (await evict(loser.model)) freed += loser.sizeBytes
    }
    const after = await check()
    return after?.ok ? undefined : after?.reason
  }

  /** The size that arrived, or undefined when it was skipped. */
  const download = async (model: string, expected: number): Promise<number | undefined> => {
    const skip = (reason: string): undefined => void plan.skipped.push({ model, reason })
    try {
      const noRoom = await noRoomFor(model, expected)
      if (input.signal.aborted) return undefined
      if (noRoom) return skip(`Not downloaded. ${noRoom}`)
      report('pulling', model, 0)
      await deps.downloads?.pull(model, input.signal, (n) => report('pulling', model, n))
      const found = (await deps.models()).find((m) => modelKey(m.name) === modelKey(model))
      if (!found) return skip('It downloaded, but Ollama does not list it.')
      digests.set(model, found.digest)
      const state = trustStateOf(model)
      if (state === 'blocked' || state === 'unreadable') return skip('Kleron refuses to load it.')
      if (state === 'quarantined') report('quarantined', model)
      return found.size
    } catch (err) {
      if (input.signal.aborted) return undefined
      warn('could not download a model to measure', err, input.runId)
      return skip(`Couldn't download it: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const pulls = new Set(plan.steps.flatMap((s) => (s.kind === 'pull' ? [s.model] : [])))
  for (const { model, sizeBytes } of plan.run) {
    if (input.signal.aborted) break
    const pulled = pulls.has(model)
    const size = pulled ? await download(model, sizeBytes) : sizeBytes
    if (input.signal.aborted) break
    if (size === undefined) {
      done++
      continue
    }
    report('evaluating', model)
    const cell = { model, numCtx: EVAL_NUM_CTX, think: 'off' as const }
    const record = await deps.runAb({
      baseUrl: deps.baseUrl,
      cells: Array.from({ length: EVAL_RUNS }, () => cell),
      tasks: [...EVAL_TASKS],
      factsFor: deps.factsFor,
      ...(pulled && { assertUsable: assertModelEvaluable }),
      signal: input.signal,
      timeoutMs: EVAL_TIMEOUT_MS,
      numPredict: EVAL_NUM_PREDICT
    })
    scores.push(...scoreModel(model, size, record.results))
    const failed = record.results.find((r) => r.verdict === 'error')
    if (failed && !input.signal.aborted) {
      const reason = `Some runs failed (${failed.error ?? 'no answer'}), so its result is incomplete.`
      plan.skipped.push({ model, reason })
    }
    done++
    report('scored', model)
  }

  const aborted = input.signal.aborted
  const winners = aborted ? {} : pickWinners(scores, bestBy)
  const proposed = aborted ? [] : losers()
  if (!aborted) {
    try {
      // Without a version, the speeds expire by age alone.
      const engineVersion = await deps.daemonVersion().catch(() => null)
      saveSpeeds(scores, digests, machine, engineVersion, deps)
    } catch (err) {
      warn('could not save measured speeds', err, input.runId)
    }
    report('winners-retained')
    if (proposed.length > 0) report('losers-evict-proposed')
    const agreed = new Set(removable().map((m) => m.model))
    for (const { model } of proposed) {
      const gone = !input.signal.aborted && agreed.has(model) && (await evict(model))
      if (!gone) report('kept', model)
    }
  } else report('aborted')
  return {
    runId: input.runId,
    scores,
    winners,
    proposedEvictions: proposed.filter((p) => !evicted.includes(p.model)),
    evicted,
    skipped: plan.skipped,
    aborted
  }
}

function warn(msg: string, err: unknown, runId: string): void {
  recordDiagnostic({
    level: 'warn',
    tag: 'ollama:eval',
    msg,
    data: { runId, error: serializeError(err) }
  })
}
