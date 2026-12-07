// familiar/squad/squadPings.ts — the squad's off-desk pings (spec-familiar-squad
// §8, R20, U32), through WS34's notification layer. One event set drives them
// and the chat app: needs you, brief, done and stuck. Each new ask pings once,
// and a job that finishes pings as done, or as brief for Orin's morning pass.
// Nothing pings while a Kleron window has focus: the Hub already shows it.
// Electron-free: `notify` and the focus test come in.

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
}

/** The event a job's move is, if any: it finished on its own. A merge you made doesn't ping. */
export function jobEvent(job: Job, from: JobState): Extract<SquadEvent, 'done' | 'brief'> | null {
  if (from !== 'running' || (job.state !== 'done' && job.state !== 'in-review')) return null
  const section = typeof job.trigger === 'object' ? job.trigger.section : undefined
  return job.familiar === BRIEF_FAMILIAR && section === ORIN_BRIEF_SECTION ? 'brief' : 'done'
}

export class SquadPings {
  /** Asks raised before the squad started wait in Needs you: they don't ping. */
  private readonly since: number
  private readonly pinged = new Set<string>()

  constructor(private readonly deps: SquadPingsDeps) {
    this.since = this.now()
  }

  /** Ping each new open ask once: called on every squad change. */
  sweep(): void {
    const on = this.deps.events()
    const open = this.deps.store.listAsks(['open'])
    for (const rec of open) {
      if (rec.createdAt < this.since || this.pinged.has(rec.id)) continue
      this.pinged.add(rec.id)
      if (askEventOn(rec.ask.kind, on)) this.ask(rec)
    }
    // An answered ask never reopens: forget it.
    const ids = new Set(open.map((r) => r.id))
    for (const id of this.pinged) if (!ids.has(id)) this.pinged.delete(id)
  }

  /** A job moved: finished jobs ping as done or brief. */
  jobChanged(job: Job, from: JobState): void {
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
