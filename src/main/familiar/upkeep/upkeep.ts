// familiar/upkeep/upkeep.ts — runs a directive's upkeep jobs (WS31-20,
// spec-familiar D4, §5.4, §12 P2). Each job on a project directive's schedule
// is one scheduler source, `access:<id>:job:<jobId>`. A `collect` template runs here in the
// host and is recorded as a `schedule` run; an agent template queues a
// `schedule` run on the RunEngine, which calls back through `UpkeepHooks` for
// its prompt and findings. Either way the result is findings, filed as deduped
// triage cards (`findings.ts`). Each fire reports as a request (spec-familiar-p3
// P2): a collect scan opens one only when something is new or resolved, and an
// agent template's run nests under the one it opens. Electron-free.

import type { RouteHints } from '../../../shared/delegate/route'
import { errorMessage } from '../../../shared/errorStrategy'
import { nextWallSlot } from '../../../shared/familiar/wallClock'
import {
  HOST_EXECUTOR,
  type FamiliarCardUpdate,
  type FamiliarTopic,
  type RequestOrigin,
  type Run,
  type RunScope,
  type RunJob,
  type UpkeepJob,
  type UpkeepFinding,
  type UpkeepTemplateInfo
} from '../../../shared/familiar/types'
import type { BriefContributor } from '../brief'
import { buildUpkeepPrompt } from '../prompt'
import type { RunEngine, UpkeepHooks, UpkeepPromptInput } from '../RunEngine'
import type { ScheduleSource, Scheduler } from '../scheduler'
import { scopeStatus, type FamiliarStore } from '../store'
import {
  recordFindings,
  resolveMissing,
  scanUpdate,
  uniqueFindings,
  upkeepBriefContributor,
  type FindingsTemplate,
  type TriageBoard
} from './findings'
import type { UpkeepContext, UpkeepTemplate } from './types'

/** The access and directive a job's schedule is on. */
interface JobScope {
  accessId: string
  directiveId: string
}

/** One fire of a job, as its request names it. */
interface Scan {
  /** `Dependencies · kleron`. */
  label: string
  /** What the request is for. */
  text: string
  origin: RequestOrigin
}

/** A job's scheduler source id. `Scheduler.nextByAccess` reads the access id back out. */
export function upkeepSourceId(accessId: string, jobId: string): string {
  return `access:${accessId}:job:${jobId}`
}

/** The template's options with the job's values, clamped to each option's range. */
export function jobOptions(
  template: Pick<UpkeepTemplate, 'options'>,
  job: UpkeepJob
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const o of template.options) {
    const raw = job.options?.[o.key]
    const n = typeof raw === 'number' && Number.isFinite(raw) ? raw : o.default
    out[o.key] = Math.min(o.max ?? Infinity, Math.max(o.min, n))
  }
  return out
}

export function templateInfo(t: UpkeepTemplate): UpkeepTemplateInfo {
  return {
    id: t.id,
    title: t.title,
    description: t.description,
    kind: t.collect ? 'collect' : 'agent',
    defaultCadence: t.defaultCadence,
    options: t.options,
    ...(t.suggestedAgent && { suggestedAgent: t.suggestedAgent })
  }
}

export interface UpkeepDeps {
  store: FamiliarStore
  scheduler: Pick<Scheduler, 'register'>
  templates: UpkeepTemplate[]
  engine: Pick<RunEngine, 'submitUpkeep' | 'openRequest'>
  board: TriageBoard
  notify(topic: FamiliarTopic): void
  now?(): number
  mintId(): string
}

interface Registered {
  /** What the source was registered with; a change re-registers it. */
  signature: string
  off(): void
}

export class Upkeep implements UpkeepHooks {
  private readonly templates: Map<string, UpkeepTemplate>
  private readonly sources = new Map<string, Registered>()
  /** Collect runs in flight, by source id, so a slow one isn't started twice. */
  private readonly collecting = new Map<string, Promise<void>>()
  private readonly abort = new AbortController()
  private disposed = false

  constructor(private readonly deps: UpkeepDeps) {
    this.templates = new Map(deps.templates.map((t) => [t.id, t]))
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  infos(): UpkeepTemplateInfo[] {
    return [...this.templates.values()].map(templateInfo)
  }

  /** Findings new or resolved since the last brief. */
  briefContributor(): BriefContributor {
    return upkeepBriefContributor({
      store: this.deps.store,
      templateTitle: (id) => this.templates.get(id)?.title ?? id
    })
  }

  // ── Schedule ───────────────────────────────────────────────────────────────

  /**
   * Register one source per job on a project directive, and drop the sources
   * of jobs that are gone. A disabled job, or a directive or access that isn't
   * active, stays registered but inactive, so the slots it misses are skipped
   * rather than caught up when it comes back. Call on start and whenever
   * accesses or directives change.
   */
  sync(): void {
    if (this.disposed) return
    const wanted = new Map<string, { signature: string; source: ScheduleSource }>()
    // Every directive's schedule: the access's default and any other it holds.
    for (const { access, directive } of this.deps.store.listScopes({ kind: 'project' })) {
      const schedule = directive.schedule
      if (!access.projectRoot || !schedule) continue
      const scope: JobScope = { accessId: access.id, directiveId: directive.id }
      for (const job of schedule.jobs) {
        // Request jobs are `ScheduledRequests`' sources.
        if (job.kind !== 'upkeep') continue
        const template = this.templates.get(job.templateId)
        if (!template) continue
        const id = upkeepSourceId(access.id, job.id)
        const label = `${template.title} · ${directive.name}`
        const offerCatchUp = schedule.offerCatchUp
        wanted.set(id, {
          signature: JSON.stringify({ label, offerCatchUp }),
          source: this.source(id, scope, job.id, label, offerCatchUp)
        })
      }
    }
    for (const [id, reg] of this.sources) {
      if (wanted.get(id)?.signature === reg.signature) continue
      reg.off()
      this.sources.delete(id)
    }
    for (const [id, { signature, source }] of wanted) {
      if (this.sources.has(id)) continue
      this.sources.set(id, { signature, off: this.deps.scheduler.register(source) })
    }
  }

  /** A job as the store has it now, with its template; null once either is gone. */
  private live(
    scope: JobScope,
    jobId: string
  ): { work: RunScope; job: UpkeepJob; template: UpkeepTemplate } | null {
    const work = this.deps.store.getScope(scope.accessId, scope.directiveId)
    const job = work?.directive.schedule?.jobs.find(
      (j): j is UpkeepJob => j.id === jobId && j.kind === 'upkeep'
    )
    const template = job && this.templates.get(job.templateId)
    return work && job && template ? { work, job, template } : null
  }

  private source(
    id: string,
    scope: JobScope,
    jobId: string,
    label: string,
    offerCatchUp: boolean
  ): ScheduleSource {
    return {
      id,
      label,
      kind: 'upkeep',
      owner: { kind: 'directive', ...scope, jobId },
      offerCatchUp,
      nextDue: (after) => {
        const live = this.live(scope, jobId)
        const schedule = live?.work.directive.schedule
        if (!live || !schedule) return null
        const at = nextWallSlot(
          {
            timezone: schedule.timezone,
            weekdays: live.job.weekdays,
            times: live.job.times,
            workingHours: schedule.workingHours,
            quietPeriods: schedule.quietPeriods
          },
          after.getTime()
        )
        return at === null ? null : new Date(at)
      },
      active: () => {
        const live = this.live(scope, jobId)
        return !!live && live.job.enabled && scopeStatus(live.work) === 'active'
      },
      fire: async (slot, { catchUp }) => this.fire(id, scope, jobId, slot, catchUp)
    }
  }

  /**
   * Start a job. A collect check runs in the background and opens a request
   * only when it finds something new or resolved; an agent template opens its
   * request and queues its run under it (P2).
   */
  private fire(
    sourceId: string,
    scope: JobScope,
    jobId: string,
    slot: Date,
    catchUp: boolean
  ): void {
    const live = this.live(scope, jobId)
    if (!live) throw new Error('This upkeep job is no longer on the directive.')
    const { work, job, template } = live
    const scan: Scan = {
      label: `${template.title} · ${work.directive.name}`,
      text: `Run the ${template.title} upkeep check for the ${work.directive.name} directive.`,
      origin: { schedule: { sourceId, slotAt: slot.getTime(), ...(catchUp && { catchUp }) } }
    }
    const runJob: RunJob = {
      jobId: job.id,
      templateId: template.id,
      title: template.title,
      catchUp,
      // `schedule_state` moves `last_fired_at` only once this fire returns.
      previousRunAt: this.deps.store.getScheduleState(sourceId)?.lastFiredAt ?? null
    }
    if (!template.collect) {
      this.deps.engine.submitUpkeep({
        accessId: work.access.id,
        directiveId: work.directive.id,
        job: runJob,
        request: {
          source: 'schedule',
          text: scan.text,
          origin: scan.origin,
          update: {
            headline: `Checking ${scan.label}`,
            body: 'Its run reports below, and files what it finds as triage cards.'
          }
        }
      })
      return
    }
    if (this.collecting.has(sourceId)) return
    const done = this.collect(work, job, template, runJob, scan).finally(() => {
      this.collecting.delete(sourceId)
    })
    this.collecting.set(sourceId, done)
  }

  // ── Collect runs ───────────────────────────────────────────────────────────

  /** Run a collect template in the host, recorded as a `schedule` run under the request it opens. */
  private async collect(
    work: RunScope,
    job: UpkeepJob,
    template: UpkeepTemplate,
    runJob: RunJob,
    scan: Scan
  ): Promise<void> {
    const { store } = this.deps
    const startedAt = this.now()
    const run: Run = {
      id: this.deps.mintId(),
      accessId: work.access.id,
      directiveId: work.directive.id,
      trigger: 'schedule',
      goalRef: null,
      state: 'running',
      worktree: null,
      recovery: { stage: 'collecting', executor: HOST_EXECUTOR },
      costUsd: 0,
      summary: null,
      createdAt: startedAt,
      startedAt,
      finishedAt: null,
      job: runJob
    }
    store.insertRun(run)
    this.deps.notify('runs')
    const notes: string[] = []
    try {
      const found = uniqueFindings(
        await template.collect!(this.context(work, job, template, runJob, notes))
      )
      if (this.disposed) return
      const now = this.now()
      const filed = recordFindings(this.findingsDeps(), { work, template, findings: found, now })
      const resolved = resolveMissing(this.findingsDeps(), {
        work,
        template,
        reported: found.map((f) => f.key),
        now
      })
      if (filed.errors.length) {
        notes.push(`Couldn't file triage cards (${filed.errors[0]}). They're retried next run.`)
      }
      store.updateRun(run.id, {
        state: 'done',
        finishedAt: now,
        summary: collectSummary(found, filed.filed, resolved.length, notes),
        recovery: { stage: 'done', executor: HOST_EXECUTOR, ...(notes.length > 0 && { notes }) }
      })
      const update = scanUpdate({
        label: scan.label,
        fresh: filed.fresh,
        resolved,
        cards: filed.cards,
        notes
      })
      if (update) this.openScan(run, work, scan, update)
    } catch (err) {
      // surfaced: the run is marked failed with the reason and a "couldn't run" update opens
      if (this.disposed) return
      store.updateRun(run.id, {
        state: 'failed',
        finishedAt: this.now(),
        recovery: {
          stage: 'failed',
          executor: HOST_EXECUTOR,
          stopReason: errorMessage(err),
          ...(notes.length > 0 && { notes })
        }
      })
      // A check that couldn't run is news too: it has no card of its own.
      this.openScan(run, work, scan, {
        headline: `${scan.label} couldn't run`,
        body: [errorMessage(err), ...notes].join(' '),
        next: 'It tries again at its next slot.'
      })
    }
    this.deps.notify('runs')
  }

  /** Open the scan's request, and nest its run under it. */
  private openScan(
    run: Run,
    work: RunScope,
    scan: Scan,
    update: Omit<FamiliarCardUpdate, 'at' | 'author'>
  ): void {
    try {
      const { requestId } = this.deps.engine.openRequest({
        source: 'schedule',
        text: scan.text,
        directiveId: work.directive.id,
        origin: scan.origin,
        update
      })
      this.deps.store.updateRun(run.id, { requestId })
    } catch (err) {
      console.warn('[familiar] an upkeep scan opened no request:', err)
    }
  }

  private context(
    work: RunScope,
    job: UpkeepJob,
    template: UpkeepTemplate,
    runJob: RunJob,
    notes: string[]
  ): UpkeepContext {
    return {
      work,
      projectRoot: work.access.projectRoot!,
      job,
      options: jobOptions(template, job),
      lastRunAt: runJob.previousRunAt,
      now: this.now(),
      openFindings: this.deps.store
        .listOpenUpkeepFindings(work.access.id, template.id)
        .map((f) => ({ key: f.key, title: f.title })),
      note: (text) => {
        const line = text.replace(/\s+/g, ' ').trim()
        if (line && !notes.includes(line)) notes.push(line)
      },
      signal: this.abort.signal
    }
  }

  private findingsDeps(): Parameters<typeof recordFindings>[0] {
    return { store: this.deps.store, board: this.deps.board }
  }

  // ── Agent runs (UpkeepHooks) ───────────────────────────────────────────────

  async prompt(input: UpkeepPromptInput): Promise<string | null> {
    const { run, work } = input
    const job = work.directive.schedule?.jobs.find(
      (j): j is UpkeepJob => j.id === run.job.jobId && j.kind === 'upkeep'
    )
    const template = this.templates.get(run.job.templateId)
    if (!template?.prompt) {
      throw new Error(`The upkeep template "${run.job.templateId}" is no longer available.`)
    }
    if (!job) throw new Error(`The upkeep job "${run.job.title}" is no longer on the directive.`)
    const notes: string[] = []
    const task = await template.prompt(this.context(work, job, template, run.job, notes))
    for (const text of notes) {
      this.deps.store.appendRunEvent(run.id, { type: 'familiar:upkeep-note', text }, this.now())
    }
    if (task === null) return null
    return buildUpkeepPrompt({
      identity: input.identity,
      work,
      notes: input.notes,
      worktree: input.worktree,
      base: input.base,
      title: template.title,
      task
    })
  }

  /** The template's router hints for a routed run (WS31-27). */
  routeHints(templateId: string): RouteHints | undefined {
    return this.templates.get(templateId)?.routeHints
  }

  report(run: Run, work: RunScope, findings: UpkeepFinding[]): { filed: number; known: number } {
    if (!run.job) throw new Error('Only an upkeep run reports findings.')
    const result = recordFindings(this.findingsDeps(), {
      work,
      template: this.findingsTemplate(run.job),
      findings,
      now: this.now()
    })
    if (result.errors.length) {
      this.deps.store.appendRunEvent(
        run.id,
        { type: 'familiar:upkeep-note', text: `Couldn't file triage cards: ${result.errors[0]}` },
        this.now()
      )
    }
    return { filed: result.filed, known: result.known }
  }

  complete(run: Run, work: RunScope, reportedKeys: string[]): void {
    if (!run.job) return
    resolveMissing(this.findingsDeps(), {
      work,
      template: this.findingsTemplate(run.job),
      reported: reportedKeys,
      now: this.now()
    })
  }

  /** A run's template as filing needs it, from the run's record when the template is gone. */
  private findingsTemplate(job: RunJob): FindingsTemplate {
    const t = this.templates.get(job.templateId)
    return t
      ? { id: t.id, title: t.title, grouped: t.grouped }
      : { id: job.templateId, title: job.title }
  }

  // ── Lifetime ───────────────────────────────────────────────────────────────

  /** Resolves once no collect run is in flight (tests). */
  async idle(): Promise<void> {
    while (this.collecting.size) await Promise.all([...this.collecting.values()])
  }

  /** Drop every source and stop collect runs from recording. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.abort.abort()
    for (const reg of this.sources.values()) reg.off()
    this.sources.clear()
  }
}

function collectSummary(
  found: UpkeepFinding[],
  filed: number,
  resolved: number,
  notes: string[]
): string {
  const parts = [
    found.length === 1 ? '1 finding' : `${found.length} findings`,
    `${filed} new card${filed === 1 ? '' : 's'}`,
    `${resolved} resolved`
  ]
  return [`${parts.join(', ')}.`, ...notes].join(' ')
}
