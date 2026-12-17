// shared/familiar/squadThread.ts — a Familiar's one ongoing Hub thread
// (spec-familiar-squad §7: R12, R23, R25, U15).
//
// The thread is a Hub chat with `origin: { kind: 'squad', familiar }`. Its turns
// run as that Familiar, and anything that changes code starts a job. Job lines
// are compact system rows linking the job chat. While a job runs, what you type
// in the thread steers that job (U15). The thread is compacted past a token
// budget, and job lines keep their links (R25).

import type { ReasoningEffort } from '../modelCapabilities'
import type { FamiliarId, Job, JobState, SquadAsk, SquadBrief, SquadFamiliarRef } from './squad'

/** A Familiar as the Hub's threads need it. */
export interface SquadRosterEntry extends SquadFamiliarRef {
  outcome: string
  on: boolean
  /** The agent/model its thread and jobs run on; null for the Squad default. */
  agent: string | null
  /** The reasoning effort override for its thread and jobs; null/undefined for the Squad default. */
  effort?: ReasoningEffort | null
}

// ── Strip tiles and peeks (§7: R24, U1, U6) ──────────────────────────────────

/**
 * What a Familiar's strip tile shows. Needs you outranks working, and working
 * outranks a pause (a paused Familiar's job parks at its next step).
 */
export type SquadFamiliarState = 'off' | 'idle' | 'working' | 'needs-you' | 'waiting' | 'paused'

/** A Familiar's tile and peek, from main on `squad:status`. */
export interface SquadFamiliarStatus {
  familiar: FamiliarId
  state: SquadFamiliarState
  /** Its open asks, oldest first. */
  asks: { id: string; label: string; createdAt: number }[]
  /** The running job. */
  job: Pick<Job, 'id' | 'title' | 'spaceId' | 'chatId' | 'startedAt'> | null
  /** Titles of its queued and parked jobs, next first (at most 2). */
  nextUp: string[]
  tally: { doneToday: number; inReview: number; nextUp: number }
  /** Why its next job can't start yet (a cap, the quota, the allowance, a pause). */
  waitReason: string | null
  /** This Familiar is paused (not the whole squad). */
  paused: boolean
  /** The whole squad is paused. */
  squadPaused: boolean
  /** When its latest job finished (opened a PR or ended), for the tile's happy face. */
  lastFinishedAt: number | null
}

// ── The Squad box (§7: U3, U18; §5: R7, R26) ─────────────────────────────────

/** The Hub's Squad box, from main on `squad:summary`. The roster lines read `squad:status`. */
export interface SquadSummary {
  /** The squad-wide pause (U18); null while the squad runs. */
  paused: { since: number; parked: number } | null
  /** This week's shared allowance (R26): paid spend since Monday 00:00. */
  allowance: {
    spentUsd: number
    capUsd: number
    resetsAt: number
    /** Jobs on a per-use brand that wait while it is spent. */
    holding: number
  }
  /** The busiest subscription window the squad runs on (R7); null when none reads. */
  quota: {
    brand: string
    label: string
    percentUsed: number
    resetsAt: number | null
    /** 0–100: no new job starts from here. */
    reservePercent: number
    /** Familiars whose next job waits on this window. */
    waiting: FamiliarId[]
  } | null
  /** The next schedule trigger of a switched-on Familiar. */
  next: { familiar: FamiliarId; at: number } | null
  /** Today's morning brief, pinned in the Hub (U36); null until today's lands. */
  brief: SquadBrief | null
}

// ── Needs you (§7: R23, U2) ──────────────────────────────────────────────────

/**
 * An open squad ask as Needs you lists it, from main on `squad:asks`. The same
 * open asks back each tile's `asks`, so the counts agree.
 */
export interface SquadAskView {
  id: string
  ask: SquadAsk
  /** The Familiar it is grouped under; null for the app's own routing asks. */
  familiar: SquadFamiliarRef | null
  /** The space it is credited to: its job's, or the routed card's. Null when its job is gone. */
  spaceId: string | null
  /** The row's line, as the peek says it. */
  label: string
  /** The job that asked, for Open job chat and the row's context. */
  job: (Pick<Job, 'id' | 'title' | 'chatId' | 'state'> & { cardId?: string }) | null
  /** The two Familiars a route ask offers. */
  options: SquadFamiliarRef[]
  /** Why the last click on it failed. */
  error?: string
  createdAt: number
}

// ── Job lines ────────────────────────────────────────────────────────────────

/**
 * What a job line reports:
 * - `started`: the job's chat is up;
 * - `in-review`: it opened a PR or moved to review;
 * - `done`: it ended (or its PR merged);
 * - `stuck`: it ran out of tries and waits for you;
 * - `asked`: it handed something back (Needs you);
 * - `steered`: you sent it a message from the thread;
 * - `taken-over`: you took the job over (U14), and its chat is yours;
 * - `checks-failed`: local checks or GitHub Actions CI failed and the job is retrying (SH10, SH11).
 */
export type SquadJobLineEvent =
  'started' | 'in-review' | 'done' | 'stuck' | 'asked' | 'steered' | 'taken-over' | 'checks-failed'

/** One job line, as stored in the thread's `squad-job-line` message part. */
export interface SquadJobLine {
  jobId: string
  familiar: FamiliarId
  event: SquadJobLineEvent
  title: string
  spaceId: string
  /** The job chat the line opens. */
  chatId?: string
  branch?: string
  prUrl?: string
  /** Resolved model/agent id or human-readable label that ran the job (CF2, CF3). */
  model?: string
  /**
   * `asked`: what it handed back; `stuck`: why; `steered`: what you said;
   * `done`, for a job with no card: its result (R30);
   * `checks-failed`: retry status line (e.g. "Checks failed — retrying (attempt 2/3)").
   */
  note?: string
  /** Optional expandable detail (e.g. check-failure headline/digest on `checks-failed`). */
  detail?: string
  at: number
}

/** The line a job's state change posts, or null for one the thread doesn't hear about. */
export function jobLineEvent(
  to: JobState,
  from: JobState,
  firstStart = from === 'queued'
): SquadJobLineEvent | null {
  if (to === from) return null
  switch (to) {
    // A resume after a quit or pause is the same job carrying on. One a pause
    // held before it ever ran (a schedule slot) is starting.
    case 'running':
      return firstStart ? 'started' : null
    case 'queued':
      // Checks or CI failed on an in-review/done job and bounced it back to retry (SH10, SH11).
      return from === 'in-review' || from === 'done' ? 'checks-failed' : null
    case 'in-review':
      return 'in-review'
    case 'done':
      return 'done'
    case 'stuck':
      return 'stuck'
    case 'taken-over':
      return 'taken-over'
    default:
      return null
  }
}

/** A job's line for `event`. */
export function jobLine(
  job: Pick<
    Job,
    'id' | 'familiar' | 'title' | 'spaceId' | 'chatId' | 'branch' | 'prUrl' | 'agentId' | 'agent'
  >,
  event: SquadJobLineEvent,
  opts: { note?: string; detail?: string; model?: string; at?: number } = {}
): SquadJobLine {
  const model = (opts.model ?? job.agentId ?? job.agent)?.trim()
  return {
    jobId: job.id,
    familiar: job.familiar,
    event,
    title: job.title,
    spaceId: job.spaceId,
    ...(job.chatId ? { chatId: job.chatId } : {}),
    ...(job.branch ? { branch: job.branch } : {}),
    ...(job.prUrl ? { prUrl: job.prUrl } : {}),
    ...(model ? { model } : {}),
    ...(opts.note ? { note: opts.note } : {}),
    ...(opts.detail ? { detail: opts.detail } : {}),
    at: opts.at ?? Date.now()
  }
}

/** What an ask's job line says it handed back; null for one the thread already hears about. */
export function askNote(ask: SquadAsk): string | null {
  switch (ask.kind) {
    case 'post':
      return `Wants to post on ${ask.target}`
    case 'delete':
      return `Wants to delete: ${ask.what}`
    case 'spend':
      return `Wants to spend: ${ask.why}`
    case 'handoff':
      return `Wants to file "${ask.title}" for another Familiar`
    case 'doc-edit':
      return ask.target === 'you'
        ? `Wants to update About you: ${ask.summary}`
        : `Wants to update its playbook: ${ask.summary}`
    // The stuck line says it; routes, domains and legacy memory aren't a job's.
    default:
      return null
  }
}

/** main → renderer: post a job line into the Familiar's thread. Payload: {@link SquadJobLine}. */
export const SQUAD_THREAD_LINE_CHANNEL = 'squad:thread-line'

// ── Addressing (R12) ─────────────────────────────────────────────────────────
// `!name`, not `@name`: `@` stays the composer's file mention (owner's call, 2026-11-21).
// The chat app takes `@name` too (§8, U30): there `@` mentions nothing of ours.

/**
 * A name after one of `sigils` at the start of a message, lowercased, and the
 * rest of the text (trimmed, maybe empty). Null when it doesn't start with one.
 */
export function addressOf(text: string, sigils = '!'): { name: string; text: string } | null {
  const m = /^(.)([\p{L}\p{N}_-]+)(?:[\s,:]+([\s\S]*))?$/u.exec(text.trim())
  if (!m || !sigils.includes(m[1])) return null
  return { name: m[2].toLowerCase(), text: (m[3] ?? '').trim() }
}

/** The Familiar a lowercased name is, by id or name. */
export function familiarNamed<T extends Pick<SquadFamiliarRef, 'id' | 'name'>>(
  name: string,
  familiars: readonly T[]
): T | undefined {
  return familiars.find((f) => f.id === name || f.name.toLowerCase() === name)
}

/**
 * `!name …` at the start of a message: the Familiar it names (by id or name,
 * any case) and the rest of the text. Null when it names no Familiar or says
 * nothing past the name.
 */
export function parseAddress(
  text: string,
  familiars: readonly Pick<SquadFamiliarRef, 'id' | 'name'>[],
  sigils = '!'
): { familiar: FamiliarId; text: string } | null {
  const address = addressOf(text, sigils)
  if (!address) return null
  const familiar = familiarNamed(address.name, familiars)
  return familiar && address.text ? { familiar: familiar.id, text: address.text } : null
}

/** Who an unaddressed message goes to (R12): routed like a card, by Jev. */
export type SquadMessageRoute =
  | { familiar: FamiliarId; by: 'sole' | 'jev'; confidence?: number }
  /** Jev isn't sure: you pick one of the two best. */
  | { options: [FamiliarId, FamiliarId] }
  | { error: string }

/**
 * Where a message sent to the squad went, as the Hub chat's route card shows
 * it. The reply is read live from the thread, after `messageId`.
 */
export type SquadRouteOutcome =
  | {
      familiar: FamiliarId
      by: 'name' | 'sole' | 'jev'
      threadId: string
      /** Your message in the thread. */
      messageId: string
      /** The message steered this running job instead of starting a turn (U15). */
      steered?: { jobId: string; spaceId: string; chatId: string; title: string }
    }
  | { options: [FamiliarId, FamiliarId] }
  | { error: string }

/** renderer → main reply to a {@link SQUAD_DELIVER_CHANNEL} request. */
export interface SquadDeliverReply {
  requestId: string
  outcome: SquadRouteOutcome
}

/** main → renderer: deliver a message to the squad (`kleron_squad_message`). */
export interface SquadDeliverRequest {
  requestId: string
  text: string
  /** Named by the Hub agent; unset routes it (R12). */
  familiar?: FamiliarId
  /**
   * It came from the chat app (U33): the turn it starts mirrors its reply
   * back there. Only that turn: the next one sent from the Hub stays there.
   */
  fromChatApp?: boolean
}

export const SQUAD_DELIVER_CHANNEL = 'squad:deliver'

/** renderer → main: a Familiar's reply to a chat-app message, to post there as it (U33). */
export interface SquadMirrorReply {
  familiar: FamiliarId
  text: string
}

export const SQUAD_MIRROR_CHANNEL = 'squad:mirror-reply'

// ── Compaction (R25) ─────────────────────────────────────────────────────────

/** What compaction reads of a thread message. */
export interface ThreadMessageLike {
  id: string
  role: string
  content: string
  parts?: readonly { type: string }[]
}

/** A job line keeps its place (and its links) through compaction. */
export function isJobLineMessage(m: ThreadMessageLike): boolean {
  return m.role === 'system' && !!m.parts?.some((p) => p.type === 'squad-job-line')
}

/** A rough token count: about four characters a token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

/**
 * The messages to fold into a summary once a thread's talk is past `budget`
 * tokens, oldest first; null while it fits. The newest talk is kept up to half
 * the budget (always the last message), so a compaction buys room for a while.
 * Job lines are never folded.
 */
export function planCompaction<T extends ThreadMessageLike>(
  messages: readonly T[],
  budget: number
): T[] | null {
  const talk = messages.filter((m) => !isJobLineMessage(m))
  const total = talk.reduce((n, m) => n + estimateTokens(m.content), 0)
  if (total <= budget || talk.length < 2) return null
  let kept = 0
  let firstKept = talk.length - 1
  for (let i = talk.length - 1; i >= 0; i--) {
    const t = estimateTokens(talk[i].content)
    if (i < talk.length - 1 && kept + t > budget / 2) break
    kept += t
    firstKept = i
  }
  const fold = talk.slice(0, firstKept)
  return fold.length ? fold : null
}

/** How long one message may run in the transcript a summary reads. */
const TRANSCRIPT_MESSAGE_CHARS = 2_000

/** The folded messages as the summarizer reads them. */
export function compactionTranscript(
  fold: readonly ThreadMessageLike[],
  familiarName: string
): string {
  return fold
    .filter((m) => m.content.trim())
    .map((m) => {
      const who = m.role === 'user' ? 'Owner' : familiarName
      const text = m.content.trim()
      const clipped =
        text.length > TRANSCRIPT_MESSAGE_CHARS
          ? `${text.slice(0, TRANSCRIPT_MESSAGE_CHARS)}…`
          : text
      return `${who}: ${clipped}`
    })
    .join('\n\n')
}

/** The heading a compaction summary starts with, so the next compaction folds it in too. */
export const THREAD_SUMMARY_HEADING = '**Earlier in this thread**'
