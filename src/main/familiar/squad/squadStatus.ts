// familiar/squad/squadStatus.ts — what each Familiar's strip tile and peek
// show (spec-familiar-squad §7: R24, U1, U6), read from the host's jobs, asks
// and pauses. Pure, so it is tested without electron.

import type { Familiar, Job, SquadAsk, SquadAskRecord } from '../../../shared/familiar/squad'
import type { SquadFamiliarStatus } from '../../../shared/familiar/squadThread'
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
