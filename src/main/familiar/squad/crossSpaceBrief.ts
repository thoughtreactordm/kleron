// familiar/squad/crossSpaceBrief.ts — Orin's cross-space morning brief
// (spec-familiar-squad R22, U34–U36, WS37-26). Orin's morning `schedule:` slot
// queues one Hub job, tied to no space, instead of a job per live space. At
// launch the host adds what the squad itself saw across every space (its open
// asks, the chats waiting on you, and its jobs' overnight results), so the brief
// covers cold spaces without waking them. Pure, so it is tested without electron.

import type { FamiliarId, Job, SquadScheduleTrigger } from '../../../shared/familiar/squad'
import type { SquadAskView } from '../../../shared/familiar/squadThread'
import { ORIN_BRIEF_SECTION } from './builtIns'

/** The Familiar whose morning pass is the brief (R22). */
export const BRIEF_FAMILIAR: FamiliarId = 'orin'

/** How far back "overnight" reaches when there is no earlier brief. */
export const BRIEF_LOOKBACK_MS = 24 * 60 * 60_000

/** Whether a slot is the brief's: Orin's morning pass, which runs once in the Hub (U34). */
export function isBriefSlot(familiar: FamiliarId, trigger: SquadScheduleTrigger): boolean {
  return familiar === BRIEF_FAMILIAR && trigger.section === ORIN_BRIEF_SECTION
}

/** A chat in a live space waiting on you (a permission or a question), from its status report. */
export interface BriefAttention {
  spaceId: string
  label: string
  /** The chat it was raised in. */
  context: string
  createdAt: number
}

export interface BriefFactsInput {
  asks: readonly SquadAskView[]
  attention: readonly BriefAttention[]
  /** Every job, oldest first. */
  jobs: readonly Job[]
  /** Where "overnight" starts: the last brief, else a day ago. */
  since: number
  spaceName(spaceId: string): string
  now: number
}

/** One fact for the brief: its line, how old it is, and whether work waits on it. */
interface Fact {
  line: string
  at: number
  blocking: boolean
}

/** Asks whose work waits until you answer. The rest (a post, a delete, a note) the job carried on past. */
const BLOCKING_ASKS: ReadonlySet<string> = new Set(['stuck', 'spend', 'route', 'handoff'])

const ago = (since: number, now: number): string => {
  const m = Math.max(0, Math.round((now - since) / 60_000))
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`
}

/**
 * Needs you across every space (U35), blocking first, then oldest first: the
 * squad's open asks, and the live spaces' chats waiting on a prompt.
 */
export function needsYouFacts(input: BriefFactsInput): string[] {
  const where = (spaceId: string | null): string =>
    spaceId ? input.spaceName(spaceId) : 'no space'
  const facts: Fact[] = [
    ...input.asks.map((a) => ({
      line:
        `${where(a.spaceId)} · ${a.familiar?.name ?? 'Routing'} · ${a.ask.kind}: ${a.label}` +
        (a.job?.cardId ? ` · card ${a.job.cardId}` : ''),
      at: a.createdAt,
      blocking: BLOCKING_ASKS.has(a.ask.kind)
    })),
    // A chat stopped on a prompt waits for you: it blocks.
    ...input.attention.map((a) => ({
      line: `${where(a.spaceId)} · chat "${a.context}": ${a.label}`,
      at: a.createdAt,
      blocking: true
    }))
  ]
  facts.sort((a, b) => Number(b.blocking) - Number(a.blocking) || a.at - b.at)
  return facts.map(
    (f) => `- ${f.blocking ? '[blocking] ' : ''}${f.line} (${ago(f.at, input.now)} old)`
  )
}

/** What the squad's jobs did since `since` (U35): PRs opened, cards done, jobs stuck. */
export function overnightFacts(input: BriefFactsInput): string[] {
  const out: string[] = []
  for (const j of input.jobs) {
    // A brief job's result is the brief itself.
    if (!j.spaceId || j.endedAt === undefined || j.endedAt < input.since) continue
    const where = input.spaceName(j.spaceId)
    const card = j.cardId ? ` · card ${j.cardId}` : ''
    const link = j.prUrl ? ` · ${j.prUrl}` : ''
    if (j.state === 'in-review' || (j.prUrl && j.state === 'done')) {
      out.push(
        `- PR ${j.state === 'done' ? 'merged' : 'opened'}: ${j.title} (${where}${card})${link}`
      )
    } else if (j.state === 'done') {
      const landed = j.landedOn ? ` · landed on ${j.landedOn}` : ''
      out.push(`- Done: ${j.title} (${where}${card})${landed}`)
    } else if (j.state === 'stuck') {
      out.push(`- Stuck: ${j.title} (${where}${card}) · ${j.waitReason ?? 'no reason given'}`)
    }
  }
  return out
}

/** The brief job's facts section, added to its brief when it first launches. */
export function briefFactsSection(input: BriefFactsInput): string[] {
  const needs = needsYouFacts(input)
  const overnight = overnightFacts(input)
  return [
    '## What the squad saw',
    '',
    `Kleron's own records across every space, as this job started. Overnight starts ${new Date(input.since).toISOString()}.`,
    '',
    'Needs you, blocking first, then oldest first:',
    ...(needs.length ? needs : ['- Nothing open.']),
    '',
    "The squad's jobs since then:",
    ...(overnight.length ? overnight : ['- None ended.'])
  ]
}
