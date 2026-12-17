// shared/familiar/squadFeed.ts — pure view-model folding for a Familiar's
// conversational thread (spec-familiar-conversational-feed CF2, CF4, CF5, CF7).
//
// Operates on the already-persisted ChatMessage[] list without mutating disk
// history, so compaction (`planCompaction`) and search stay untouched:
// - Folds consecutive `squad-job-line` messages for the same `jobId` into one
//   living row with a chronological `steps[]` timeline.
// - Attaches a `steered` job line to the user message right before it as a
//   subtle `userContext` label instead of rendering a separate system card.
// - Marks consecutive Familiar items (`agent` replies or `squad-job-line`
//   updates) as `grouped: true` unless a user message intervenes or the model
//   changes.

import type { SquadAsk, SquadDocEditTarget } from './squad'
import { askNote, type SquadAskView, type SquadJobLine } from './squadThread'

export interface SquadFeedPartLike {
  type: string
  line?: unknown
  toolName?: string
  callId?: string
  toolInput?: Record<string, unknown>
  content?: string
  isError?: boolean
  reaction?: 'up' | 'down'
  context?: string
}

export interface SquadFeedMessageLike {
  id: string
  role: string
  content: string
  timestamp: string
  agentLabel?: string
  parts?: readonly SquadFeedPartLike[]
}

export interface SquadFeedRow<T extends SquadFeedMessageLike, M = unknown> {
  msg: T
  mark?: M
  /**
   * True when this Familiar item continues the previous Familiar item on the
   * same model, so the avatar and `Name · time · model` header are suppressed.
   */
  grouped: boolean
  /**
   * For a folded `squad-job-line` row: all chronological lifecycle events
   * collapsed into this single living row (length >= 2 when folded).
   */
  jobSteps?: SquadJobLine[]
  /**
   * For a user message that steered a running job: a quiet context label
   * (e.g. `Steered WS43-12 · Resizable familiar popover`).
   */
  userContext?: string
  /**
   * For a Familiar reply that called `kleron_squad_propose_edit` successfully:
   * the proposed target (`'playbook'` or `'you'`), surfaced as a quiet chip
   * above the inline Apply ask (spec-familiar-polish-2 §7.3, FP5).
   */
  editProposed?: SquadDocEditTarget
}

function jobLineOf(msg: SquadFeedMessageLike): SquadJobLine | null {
  if (msg.role !== 'system' || !msg.parts) return null
  const part = msg.parts.find(
    (p) => p.type === 'squad-job-line' && p.line && typeof p.line === 'object'
  )
  return (part?.line as SquadJobLine | undefined) ?? null
}

function targetOfProposalPart(part: SquadFeedPartLike): SquadDocEditTarget {
  const inputTarget = part.toolInput?.target
  if (inputTarget === 'you' || inputTarget === 'playbook') return inputTarget
  if (typeof part.content === 'string') {
    try {
      const parsed = JSON.parse(part.content) as { target?: unknown }
      if (parsed?.target === 'you' || parsed?.target === 'playbook') return parsed.target
    } catch {
      // non-JSON tool result text: default to playbook below
    }
  }
  return 'playbook'
}

function proposedEditTarget(msg: SquadFeedMessageLike): SquadDocEditTarget | undefined {
  if (msg.role !== 'agent' || !msg.parts) return undefined
  const errorCallIds = new Set<string>()
  const resultByCallId = new Map<string, SquadFeedPartLike>()
  for (const p of msg.parts) {
    if (p.type === 'tool-result' && p.callId) {
      resultByCallId.set(p.callId, p)
      if (p.isError) errorCallIds.add(p.callId)
    }
  }
  for (const p of msg.parts) {
    if (
      (p.type === 'tool-use' || p.type === 'tool-result') &&
      typeof p.toolName === 'string' &&
      p.toolName.toLowerCase().includes('kleron_squad_propose_edit') &&
      !p.isError
    ) {
      if (p.callId && errorCallIds.has(p.callId)) continue
      const linkedResult = p.callId ? resultByCallId.get(p.callId) : undefined
      if (p.toolInput?.target === 'you' || p.toolInput?.target === 'playbook') {
        return p.toolInput.target
      }
      if (linkedResult) return targetOfProposalPart(linkedResult)
      return targetOfProposalPart(p)
    }
  }
  return undefined
}

function askAnswerContextOf(msg: SquadFeedMessageLike): string | undefined {
  if (msg.role !== 'user' || !msg.parts) return undefined
  const part = msg.parts.find(
    (p) => p.type === 'squad-ask-answer' && typeof p.context === 'string' && p.context.trim()
  )
  return part?.context?.trim()
}

function isFamiliarSpeaker(msg: SquadFeedMessageLike): boolean {
  return msg.role === 'agent' || jobLineOf(msg) !== null
}

function modelKeyOf<T extends SquadFeedMessageLike, M>(row: SquadFeedRow<T, M>): string | null {
  const line = jobLineOf(row.msg)
  const lineModel =
    line?.model?.trim() ||
    row.jobSteps
      ?.slice()
      .reverse()
      .find((s) => s.model?.trim())
      ?.model?.trim()
  const label = lineModel || row.msg.agentLabel?.trim()
  return label ? label.toLowerCase() : null
}

/**
 * Fold a Familiar thread's rows into conversational groups:
 * 1. Attach `steered` job lines onto the immediately preceding user message.
 * 2. Collapse consecutive job lines with the same `jobId` into one row
 *    (keeping the latest event as `msg` and the full sequence in `jobSteps`).
 * 3. Compute `grouped` for consecutive Familiar items unless the model changes.
 */
export function foldSquadFeedRows<T extends SquadFeedMessageLike, M = unknown>(
  rows: readonly { msg: T; mark?: M }[]
): SquadFeedRow<T, M>[] {
  const out: SquadFeedRow<T, M>[] = []

  for (const row of rows) {
    const line = jobLineOf(row.msg)
    const prev = out[out.length - 1]

    // 1. Fold `steered` system line onto the preceding user bubble.
    if (line?.event === 'steered' && prev && prev.msg.role === 'user') {
      prev.userContext = `Steered ${line.title}`
      continue
    }

    // 2. Collapse consecutive job lines for the same jobId into one living row.
    if (line && prev) {
      const prevLine = jobLineOf(prev.msg)
      if (prevLine && prevLine.jobId === line.jobId) {
        const steps = prev.jobSteps ? [...prev.jobSteps, line] : [prevLine, line]
        prev.msg = row.msg
        prev.mark = row.mark
        prev.jobSteps = steps
        continue
      }
    }

    // 2b. When a job finishes (`in-review` or `done`), fold an earlier standalone
    //     `started` row for the same jobId into this final row's steps so the
    //     thread reads as one conversational message, not "Started X" + "Finished X" (FP1).
    let foldedStarted: SquadJobLine[] | undefined
    if (line && (line.event === 'in-review' || line.event === 'done')) {
      const startIdx = out.findIndex((candidate) => {
        const candLine = jobLineOf(candidate.msg)
        return (
          candLine !== null &&
          candLine.jobId === line.jobId &&
          candLine.event === 'started' &&
          !candidate.jobSteps
        )
      })
      if (startIdx !== -1) {
        const [removed] = out.splice(startIdx, 1)
        const startLine = jobLineOf(removed.msg)
        if (startLine) foldedStarted = [startLine, line]
      }
    }

    const answerContext = askAnswerContextOf(row.msg)
    const editProposed = proposedEditTarget(row.msg)
    out.push({
      msg: row.msg,
      ...(row.mark !== undefined ? { mark: row.mark } : {}),
      grouped: false,
      ...(foldedStarted ? { jobSteps: foldedStarted } : {}),
      ...(answerContext ? { userContext: answerContext } : {}),
      ...(editProposed ? { editProposed } : {})
    })
  }

  // 3. Compute model-aware grouping across consecutive Familiar rows.
  let activeModel: string | null = null
  for (let i = 0; i < out.length; i++) {
    const cur = out[i]
    if (!isFamiliarSpeaker(cur.msg)) {
      activeModel = null
      continue
    }
    const prev = i > 0 ? out[i - 1] : null
    const curModel = modelKeyOf(cur)
    if (prev && isFamiliarSpeaker(prev.msg)) {
      const modelChanged = activeModel !== null && curModel !== null && curModel !== activeModel
      cur.grouped = !modelChanged
      if (curModel !== null) activeModel = curModel
    } else {
      cur.grouped = false
      activeModel = curModel
    }
  }

  return out
}

const BATCH_NOTE_KIND: ReadonlyArray<[RegExp, SquadAsk['kind']]> = [
  [/^Wants to delete \d+/, 'delete'],
  [/^Wants to post \d+/, 'post'],
  [/^Wants to spend \(\d+/, 'spend'],
  [/^Wants to file \d+/, 'handoff']
]

const SINGLE_ASK_NOTE_PREFIXES = [
  'Wants to post on ',
  'Wants to delete: ',
  'Wants to spend: ',
  'Wants to file "'
]

/**
 * Find the open `SquadAskView`(s) corresponding to an `asked` job line in a
 * Familiar's thread (spec-familiar-conversational-feed CF5).
 *
 * Matches single asks by exact `askNote`, coalesced bursts by batch kind, and
 * avoids false positives when an earlier ask on the same job was already
 * answered while a newer ask remains open.
 */
export function matchingOpenAsksForLine(
  line: SquadJobLine,
  asks: readonly SquadAskView[]
): SquadAskView[] {
  if (line.event !== 'asked' || !asks.length) return []

  const jobAsks = asks.filter((a) => {
    const askJobId = 'jobId' in a.ask ? a.ask.jobId : a.job?.id
    if (askJobId !== line.jobId) return false
    if (a.familiar && a.familiar.id !== line.familiar) return false
    return true
  })
  if (!jobAsks.length) return []

  const note = line.note?.trim()
  if (!note) return jobAsks

  const exact = jobAsks.filter((a) => askNote(a.ask) === note)
  if (exact.length) return exact

  for (const [pattern, kind] of BATCH_NOTE_KIND) {
    if (pattern.test(note)) {
      return jobAsks.filter((a) => a.ask.kind === kind)
    }
  }

  if (SINGLE_ASK_NOTE_PREFIXES.some((prefix) => note.startsWith(prefix))) {
    return []
  }

  const byLabel = jobAsks.filter((a) => a.label === note)
  return byLabel.length ? byLabel : jobAsks
}
