// familiar/squad/squadStatus.ts — what each Familiar's strip tile and peek
// show (spec-familiar-squad §7: R24, U1, U6), read from the host's jobs, asks
// and pauses. Pure, so it is tested without electron.

import type {
  Familiar,
  FamiliarId,
  Job,
  SquadAsk,
  SquadAskRecord,
  SquadFamiliarRef
} from '../../../shared/familiar/squad'
import type { SquadAskView, SquadFamiliarStatus } from '../../../shared/familiar/squadThread'
import { askNote } from './squadThreads'

export interface SquadStatusInput {
  familiars: readonly Familiar[]
  /** Every job, oldest first (the store's order). */
  jobs: readonly Job[]
  /** The open asks, oldest first. */
  asks: readonly SquadAskRecord[]
  pauses: { squad: boolean; familiars: ReadonlySet<string> }
  now: number
}

/** How many next-up titles a peek lists. */
const NEXT_UP_SHOWN = 2

/** An open ask as one line of a peek. */
export function askLabel(ask: SquadAsk): string {
  if (ask.kind === 'stuck') return `Stuck: ${ask.note}`
  if (ask.kind === 'route') return `Pick a Familiar for "${ask.title}"`
  if (ask.kind === 'domain') return `A new domain: ${ask.draft.name}`
  if (ask.kind === 'memory') return 'A memory to keep'
  return askNote(ask) ?? 'Waiting on you'
}

function startOfDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** Each Familiar's tile and peek, in roster order. */
export function familiarStatuses(input: SquadStatusInput): SquadFamiliarStatus[] {
  const today = startOfDay(input.now)
  return input.familiars.map((f) => {
    const jobs = input.jobs.filter((j) => j.familiar === f.id)
    const running = jobs.find((j) => j.state === 'running') ?? null
    const next = jobs.filter((j) => j.state === 'queued' || j.state === 'parked')
    const asks = input.asks
      .filter((a) => a.familiar === f.id && a.state === 'open')
      .map((a) => ({ id: a.id, label: askLabel(a.ask), createdAt: a.createdAt }))
    const paused = input.pauses.familiars.has(f.id)
    const waitReason = running?.waitReason ?? next.find((j) => j.waitReason)?.waitReason ?? null
    const finished = jobs
      .filter((j) => (j.state === 'in-review' || j.state === 'done') && j.endedAt)
      .map((j) => j.endedAt!)
    const state: SquadFamiliarStatus['state'] = !f.on
      ? 'off'
      : asks.length
        ? 'needs-you'
        : running
          ? 'working'
          : paused || input.pauses.squad
            ? 'paused'
            : next.length && waitReason
              ? 'waiting'
              : 'idle'
    return {
      familiar: f.id,
      state,
      asks,
      job: running
        ? {
            id: running.id,
            title: running.title,
            spaceId: running.spaceId,
            chatId: running.chatId,
            ...(running.startedAt ? { startedAt: running.startedAt } : {})
          }
        : null,
      nextUp: next.slice(0, NEXT_UP_SHOWN).map((j) => j.title),
      tally: {
        doneToday: jobs.filter((j) => j.state === 'done' && (j.endedAt ?? 0) >= today).length,
        inReview: jobs.filter((j) => j.state === 'in-review').length,
        nextUp: next.length
      },
      waitReason,
      paused,
      squadPaused: input.pauses.squad,
      lastFinishedAt: finished.length ? Math.max(...finished) : null
    }
  })
}

/**
 * The open asks as Needs you lists them (R23, U2), oldest first. Each is
 * credited to its job's space, or a route ask to its card's. These are the
 * same records the tiles count, so the two agree.
 */
export function askViews(input: {
  familiars: readonly Familiar[]
  jobs: readonly Job[]
  asks: readonly SquadAskRecord[]
}): SquadAskView[] {
  const byId = new Map(input.familiars.map((f) => [f.id, f]))
  const jobs = new Map(input.jobs.map((j) => [j.id, j]))
  const ref = (id: FamiliarId): SquadFamiliarRef => {
    const f = byId.get(id)
    // A Familiar whose file went away keeps its asks, with a plain face.
    return { id, name: f?.name ?? id, avatar: f?.avatar ?? { species: 'cat', color: 'stone' } }
  }
  return input.asks
    .filter((a) => a.state === 'open')
    .map((rec) => {
      const job = 'jobId' in rec.ask ? (jobs.get(rec.ask.jobId) ?? null) : null
      return {
        id: rec.id,
        ask: rec.ask,
        familiar: rec.familiar ? ref(rec.familiar) : null,
        spaceId: rec.ask.kind === 'route' ? rec.ask.spaceId : (job?.spaceId ?? null),
        label: askLabel(rec.ask),
        job: job
          ? {
              id: job.id,
              title: job.title,
              chatId: job.chatId,
              state: job.state,
              ...(job.cardId ? { cardId: job.cardId } : {})
            }
          : null,
        options: rec.ask.kind === 'route' ? rec.ask.options.map(ref) : [],
        ...(rec.error ? { error: rec.error } : {}),
        createdAt: rec.createdAt
      }
    })
}
