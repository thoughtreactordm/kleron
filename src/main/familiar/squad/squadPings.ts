// familiar/squad/squadPings.ts — the squad's off-desk pings (spec-familiar-squad
// §8, R20, U32; spec-squad-hardening §4.3, SH8), through WS34's notification
// layer. One event set drives them and the chat app: needs you, brief, done and
// stuck. New asks buffer for 4s per `(familiar, spaceId)` so a burst (e.g. 23
// branch deletions) fires one summary push instead of 23 priority-4 phone
// pushes. Nothing pings while a Kleron window has focus: the Hub already shows
// it. Electron-free: `notify` and the focus test come in.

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

/** How long new asks buffer per `(familiar, spaceId)` before pushing (SH8). */
export const PING_COALESCE_MS = 4_000

export interface SquadPingsDeps {
  store: Pick<SquadStore, 'listAsks' | 'getJob'>
  squad: () => SquadSnapshot
  /** Which events are on: `familiar.notify.*`, read per ping. */
  events: () => SquadEventSwitches
  /** A Kleron window has focus, so you're already looking (WS34's gate, N4). */
  focused: () => boolean
  spaceName: (spaceId: string) => string | undefined
  /** The notification layer's `notify`. */
  notify: (req: NotifyRequest) => void
  /**
   * Done as a line in the chat app, as the Familiar. Asks post there on their
   * own, and the brief posts itself whole whenever the app is paired (WS37-26, U36).
   */
  say?: (familiar: FamiliarId, text: string) => void
  now?: () => number
  /** Override the burst-coalescing window in tests; defaults to {@link PING_COALESCE_MS}. */
  coalesceMs?: number
}

/** The event a job's move is, if any: it finished on its own. A merge you made doesn't ping. */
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

  /** Buffer each new open ask once per `(familiar, spaceId)`: called on every squad change. */
  sweep(): void {
    if (this.disposed) return
    const on = this.deps.events()
    const open = this.deps.store.listAsks(['open'])
    for (const rec of open) {
      if (rec.createdAt < this.since || this.pinged.has(rec.id)) continue
      this.pinged.add(rec.id)
      if (askEventOn(rec.ask.kind, on)) this.bufferAsk(rec)
    }
    // An answered ask never reopens: forget it.
    const ids = new Set(open.map((r) => r.id))
    for (const id of this.pinged) if (!ids.has(id)) this.pinged.delete(id)
  }

  /** Flush any pending ask buffers immediately (e.g. when a job finishes). */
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

  /** A job moved: flush any buffered asks from it, and finished jobs ping as done or brief. */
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

  /** One summary push for a burst of `>= 2` asks from the same `(familiar, spaceId)` (SH8, N7). */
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
      console.warn('[squad] ping failed:', err instanceof Error ? err.message : err)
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
