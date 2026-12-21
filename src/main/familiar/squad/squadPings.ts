// The squad's off-desk pings. New asks buffer for 4 s, so a burst sends one summary push instead
// of one per ask.
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../../diagnostics/record'
import {
  askEventOn,
  type FamiliarId,
  type Job,
  type JobState,
  type SquadAskRecord,
  type SquadEvent,
  type SquadEventSwitches,
  type SquadSnapshot
} from '../../../shared/familiar/squad'
import type { NotifyRequest } from '../../../shared/notifications'
import type { SquadStore } from './SquadStore'
import { askLabel } from './squadStatus'
import { ORIN_BRIEF_SECTION } from './builtIns'
import { BRIEF_FAMILIAR } from './crossSpaceBrief'

export const PING_COALESCE_MS = 4_000

export interface SquadPingsDeps {
  store: Pick<SquadStore, 'listAsks' | 'getJob'>
  squad: () => SquadSnapshot

  events: () => SquadEventSwitches

  focused: () => boolean
  spaceName: (spaceId: string) => string | undefined

  notify: (req: NotifyRequest) => void

  say?: (familiar: FamiliarId, text: string) => void
  now?: () => number

  coalesceMs?: number
}

export function jobEvent(job: Job, from: JobState): Extract<SquadEvent, 'done' | 'brief'> | null {
  if (from !== 'running' || (job.state !== 'done' && job.state !== 'in-review')) return null
  const section = typeof job.trigger === 'object' ? job.trigger.section : undefined
  return job.familiar === BRIEF_FAMILIAR && section === ORIN_BRIEF_SECTION ? 'brief' : 'done'
}

interface PendingBuffer {
  familiar: FamiliarId | null
  spaceId: string | undefined
  recs: SquadAskRecord[]
  timer: ReturnType<typeof setTimeout>
}

export class SquadPings {
  /** Asks raised before the squad started wait in Needs you: they don't ping. */
  private readonly since: number
  private readonly pinged = new Set<string>()
  private readonly buffers = new Map<string, PendingBuffer>()
  private readonly coalesceMs: number
  private disposed = false

  constructor(private readonly deps: SquadPingsDeps) {
    this.since = this.now()
    this.coalesceMs = deps.coalesceMs ?? PING_COALESCE_MS
  }

  sweep(): void {
    if (this.disposed) return
    const on = this.deps.events()
    const open = this.deps.store.listAsks(['open'])
    for (const rec of open) {
      if (rec.createdAt < this.since || this.pinged.has(rec.id)) continue
      this.pinged.add(rec.id)
      if (askEventOn(rec.ask.kind, on)) this.bufferAsk(rec)
    }

    const ids = new Set(open.map((r) => r.id))
    for (const id of this.pinged) if (!ids.has(id)) this.pinged.delete(id)
  }

  flush(filter?: { familiar?: FamiliarId | null; spaceId?: string; jobId?: string }): void {
    if (this.disposed) return
    for (const [key, buf] of [...this.buffers]) {
      if (filter) {
        const matchPair =
          filter.familiar !== undefined &&
          buf.familiar === filter.familiar &&
          buf.spaceId === filter.spaceId
        const matchJob =
          filter.jobId !== undefined &&
          buf.recs.some((r) => 'jobId' in r.ask && r.ask.jobId === filter.jobId)
        if (!matchPair && !matchJob) continue
      }
      this.flushKey(key)
    }
  }

  jobChanged(job: Job, from: JobState): void {
    if (from === 'running' && job.state !== 'running') {
      this.flush({ familiar: job.familiar, spaceId: job.spaceId, jobId: job.id })
    }
    const event = jobEvent(job, from)
    if (!event || !this.deps.events()[event]) return
    const name = this.familiarName(job.familiar)
    const where = this.where(job.spaceId)
    const what = event === 'brief' ? 'Your brief is ready' : 'Finished a job'
    if (event === 'done') this.deps.say?.(job.familiar, `Done: ${job.title}`)
    this.ping({
      title: `${name}: ${what}${where}`,
      body: event === 'brief' ? undefined : job.title,

      // N7: the push names the Familiar and the space, never the job's title.
      push: { title: `${name}${where}`, message: `${what}.`, tags: ['white_check_mark'] },
      target: { kind: 'familiar', familiar: job.familiar, open: 'thread' }
    })
  }

  dispose(): void {
    this.disposed = true
    for (const buf of this.buffers.values()) clearTimeout(buf.timer)
    this.buffers.clear()
  }

  private bufferAsk(rec: SquadAskRecord): void {
    const spaceId = this.spaceOf(rec)
    const key = `${rec.familiar ?? ''}\0${spaceId ?? ''}`
    const existing = this.buffers.get(key)
    if (existing) {
      existing.recs.push(rec)
      clearTimeout(existing.timer)
      existing.timer = setTimeout(() => this.flushKey(key), this.coalesceMs)
      return
    }
    const timer = setTimeout(() => this.flushKey(key), this.coalesceMs)
    this.buffers.set(key, { familiar: rec.familiar, spaceId, recs: [rec], timer })
  }

  private flushKey(key: string): void {
    const buf = this.buffers.get(key)
    if (!buf) return
    this.buffers.delete(key)
    clearTimeout(buf.timer)
    if (this.disposed) return

    // Drop asks that were already resolved before the coalescing window elapsed.
    const openIds = new Set(this.deps.store.listAsks(['open']).map((r) => r.id))
    const active = buf.recs.filter((r) => openIds.has(r.id))
    if (!active.length) return
    if (active.length === 1) {
      this.ask(active[0])
      return
    }
    this.askBatch(buf.familiar, buf.spaceId, active)
  }

  private ask(rec: SquadAskRecord): void {
    const familiar = rec.familiar
    const name = familiar ? this.familiarName(familiar) : 'Jev'
    const where = this.where(this.spaceOf(rec))
    const stuck = rec.ask.kind === 'stuck'
    const what = stuck ? 'A job is stuck' : 'Needs you'
    this.ping({
      title: `${name}: ${what}${where}`,
      body: askLabel(rec.ask),
      push: {
        title: `${name}${where}`,
        message: stuck
          ? 'A job is stuck and waits on you.'
          : 'Something waits on you in Needs you.',
        priority: 4,
        tags: [stuck ? 'warning' : 'raising_hand']
      },
      target: { kind: 'familiar', ...(familiar ? { familiar } : {}), open: 'needs-you' }
    })
  }

  private askBatch(
    familiar: FamiliarId | null,
    spaceId: string | undefined,
    recs: readonly SquadAskRecord[]
  ): void {
    const name = familiar ? this.familiarName(familiar) : 'Jev'
    const where = this.where(spaceId)
    const count = recs.length
    const anyStuck = recs.some((r) => r.ask.kind === 'stuck')
    this.ping({
      title: `${name}: ${count} items need you${where}`,
      body: `${count} items waiting in Needs you.`,

      // N7: names only the Familiar, space, and count — never job or target titles.
      push: {
        title: `${name}${where}`,
        message: `${name}${where}: ${count} items waiting in Needs you.`,
        priority: 4,
        tags: [anyStuck ? 'warning' : 'raising_hand']
      },
      target: { kind: 'familiar', ...(familiar ? { familiar } : {}), open: 'needs-you' }
    })
  }

  private ping(req: Omit<NotifyRequest, 'type'>): void {
    if (this.deps.focused()) return
    try {
      this.deps.notify({ type: 'familiar', ...req })
    } catch (err) {
      recordDiagnostic({
        level: 'warn',
        tag: 'squad',
        msg: 'ping failed',
        data: { error: serializeError(err) }
      })
    }
  }

  private spaceOf(rec: SquadAskRecord): string | undefined {
    const { ask } = rec
    if ('spaceId' in ask) return ask.spaceId
    if ('jobId' in ask) return this.deps.store.getJob(ask.jobId)?.spaceId
    return undefined
  }

  private where(spaceId: string | undefined): string {
    const name = spaceId ? (this.deps.spaceName(spaceId) ?? spaceId) : undefined
    return name ? ` in ${name}` : ''
  }

  private familiarName(id: FamiliarId): string {
    return this.deps.squad().familiars.find((f) => f.id === id)?.name ?? id
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }
}
