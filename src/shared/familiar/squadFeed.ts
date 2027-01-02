// Pure view-model folding of a Familiar's thread. It works on the persisted ChatMessage[] without
// mutating disk history, so compaction (`planCompaction`) and search stay untouched.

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
   * (e.g. `Sent to WS43-12 · Resizable familiar popover`).
   */
  userContext?: string
  /**
   * For a Familiar reply that called `kleron_squad_propose_edit` successfully: the proposed target
   * (`'playbook'` or `'you'`), surfaced as a quiet chip above the inline Apply ask.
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

export const SQUAD_FEED_TIME_GAP_MS = 20 * 60 * 1000

const CODE_OR_PATH_RE =
  /`|(?:^|\s)[\w.-]+\/[\w./-]+|\.(?:ts|tsx|js|jsx|vue|md|json|css|scss|html|py|rs|go|sh|ya?ml)\b/i

const GREETING_OR_ACK_RE =
  /^(?:hi|hey|hello|yo|morning|afternoon|evening|thanks|thank you|thx|ty|cheers|nice|cool|awesome|great|got it|sounds good|ok|okay|noted|perfect|lgtm)[\s!.,?]*$/i

const STEER_LEAD_RE =
  /^(?:also|actually|wait|hold on|stop|skip|don't|do not|dont|never|please|can you|could you|would you|will you|make sure|remember|try|use|add|fix|change|update|remove|delete|drop|keep|check|run|test|push|open|work|take|pick|focus|ignore|switch|revert|leave|instead|include|cover|handle|avoid|prefer|rename|move|refactor|split|merge|commit|ship|deploy|build|install)\b/i

const QUESTION_LEAD_RE =
  /^(?:what|what's|whats|why|how|how's|hows|who|when|where|which|is|are|do|does|did|have|has|any)\b/i

/**
 * Classifies a message sent to a Familiar while it has an active job:
 * - `'question'`: brief greeting or informational question answered directly in the Familiar thread
 *   without interrupting the running job.
 * - `'steer'`: directive, work request, code/path reference, or pinned context forwarded to the job.
 */
export function classifyActiveJobMessage(input: {
  text?: string
  parts?: readonly { type: string }[]
}): 'question' | 'steer' {
  if (input.parts && input.parts.length > 0) return 'steer'
  const text = (input.text ?? '').trim()
  if (!text) return 'steer'
  if (CODE_OR_PATH_RE.test(text)) return 'steer'
  if (GREETING_OR_ACK_RE.test(text)) return 'question'
  if (STEER_LEAD_RE.test(text)) return 'steer'
  if (text.endsWith('?') && QUESTION_LEAD_RE.test(text)) return 'question'
  return 'steer'
}

/** First-person in-thread acknowledgment posted when a user message steers a running job. */
export function formatSteerAck(jobTitle: string, streaming: boolean): string {
  return streaming
    ? `Passed that along to **${jobTitle}** — I'll pick it up at my next step and share the update here.`
    : `Passed that along to **${jobTitle}** — I'll share the update here once it lands.`
}

/** Trims a job chat's textual reply into a concise in-thread relay without tool transcripts. */
export function summarizeSteerReply(
  raw: string,
  maxChars = 500
): { text: string; truncated: boolean } {
  const normalized = raw.trim().replace(/\n{3,}/g, '\n\n')
  if (!normalized) return { text: '', truncated: false }
  if (normalized.length <= maxChars) return { text: normalized, truncated: false }

  const slice = normalized.slice(0, maxChars)
  const paraBreak = slice.lastIndexOf('\n\n')
  if (paraBreak >= Math.floor(maxChars * 0.45)) {
    return { text: `${slice.slice(0, paraBreak).trimEnd()}…`, truncated: true }
  }
  const sentenceBreak = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? ')
  )
  if (sentenceBreak >= Math.floor(maxChars * 0.45)) {
    return { text: `${slice.slice(0, sentenceBreak + 1).trimEnd()}…`, truncated: true }
  }
  const wordBreak = slice.lastIndexOf(' ')
  const cut = wordBreak >= Math.floor(maxChars * 0.5) ? slice.slice(0, wordBreak) : slice
  return { text: `${cut.trimEnd()}…`, truncated: true }
}

function exceededTimeGap(prevTs: string, curTs: string, gapMs: number): boolean {
  const prevMs = Date.parse(prevTs)
  const curMs = Date.parse(curTs)
  if (Number.isNaN(prevMs) || Number.isNaN(curMs)) return false
  if (new Date(prevMs).toDateString() !== new Date(curMs).toDateString()) return true
  return curMs - prevMs >= gapMs
}

export interface FoldSquadFeedOptions {
  /** Minimum elapsed ms between two consecutive Familiar posts that breaks grouping. */
  timeGapMs?: number
}

/**
 * Folds thread rows into groups. Steered job lines attach to the user message before them; job
 * lines sharing a `jobId` collapse into one row showing the latest event, with the full sequence
 * in `jobSteps`; `grouped` marks a Familiar item that follows one on the same model within the
 * time-gap threshold on the same day.
 */
export function foldSquadFeedRows<T extends SquadFeedMessageLike, M = unknown>(
  rows: readonly { msg: T; mark?: M }[],
  opts: FoldSquadFeedOptions = {}
): SquadFeedRow<T, M>[] {
  const timeGapMs = opts.timeGapMs ?? SQUAD_FEED_TIME_GAP_MS
  const out: SquadFeedRow<T, M>[] = []

  for (const row of rows) {
    const line = jobLineOf(row.msg)
    const prev = out[out.length - 1]

    if (line?.event === 'steered' && prev && prev.msg.role === 'user') {
      prev.userContext = `Sent to ${line.title}`
      continue
    }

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

    // When a job finishes (`in-review` or `done`), an earlier standalone `started` row for the
    // same `jobId` folds into this row's steps, so the thread reads as one message.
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
      const timeBroken = exceededTimeGap(prev.msg.timestamp, cur.msg.timestamp, timeGapMs)
      cur.grouped = !modelChanged && !timeBroken
      activeModel = timeBroken ? curModel : (curModel ?? activeModel)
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
 * Finds the open `SquadAskView`(s) for an `asked` job line. Matches a single ask by exact
 * `askNote`, a coalesced burst by batch kind, and skips an earlier ask already answered while a
 * newer one on the same job stays open.
 */
export function matchingOpenAsksForLine(
  line: SquadJobLine,
  asks: readonly SquadAskView[]
): SquadAskView[] {
  if (line.event !== 'asked' || !asks.length) return []
  const note = line.note?.trim()

  // A doc-edit ask names no job, so only its note ties it to the line.
  const edits = asks.filter(
    (a) => a.ask.kind === 'doc-edit' && a.familiar?.id === line.familiar && askNote(a.ask) === note
  )
  if (edits.length) return edits

  const jobAsks = asks.filter((a) => {
    const askJobId = 'jobId' in a.ask ? a.ask.jobId : a.job?.id
    if (askJobId !== line.jobId) return false
    if (a.familiar && a.familiar.id !== line.familiar) return false
    return true
  })
  if (!jobAsks.length) return []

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
