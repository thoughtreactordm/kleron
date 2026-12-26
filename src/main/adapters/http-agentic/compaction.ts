// compaction.ts — two-stage context compaction for the HTTP-agentic loop
// (Ollama, OpenRouter, Vercel AI Gateway; spec-chat-compaction CC2, CC5, CC6, §5).
//
// Stage 1 (tool-result pruning) is a VIEW: each provider request goes out with
// old tool output stubbed, while the session's history keeps it in full.
// Stage 2 (rolling checkpoint) folds the turns before a recency tail into one
// summary message, in place. Neither touches the stored chat: a checkpoint is
// a pointer (`upToMessageId`) plus its summary, and resume hydration rebuilds
// the history from the latest one.
//
// Pure: the session supplies the model call and the store (`CheckpointDeps`),
// so everything here runs under test without Electron.

import { isHttpAgenticBrand } from '../../../shared/adapters'
import { isAgentBrand } from '../../../shared/adapters/types'
import { plainDistill, type DistillMessage } from '../../../shared/chatDistill'
import {
  CHARS_PER_TOKEN,
  clipTranscriptText,
  estimateTokens,
  formatTranscript
} from '../../../shared/chatTranscript'
import type { ChatMessagePart, ChatMessageRole } from '../../../shared/chat'
import type { CompactionTrigger } from '../../../shared/streamEvents'
import {
  findLatestPlanKey,
  formatHandoffMessage,
  type HandoffFormatOptions
} from '../../services/chatHandoffFormat'
import { TOOL_IMAGES_PREFIX, type ChatMessage } from './request'

export { estimateTokens }

/** Stage 1 starts once the estimated prompt reaches this share of the window. */
export const PRUNE_RATIO = 0.6
/** Tool output at or under this many characters is cheap enough to keep. */
export const PRUNE_MIN_CHARS = 500
/** A rough prompt cost for one image (providers bill them far above their base64 length). */
const IMAGE_TOKENS = 800
/** The newest talk a checkpoint keeps verbatim: this share of the window. */
const TAIL_RATIO = 0.25
/** How long one message may run in the transcript the summarizer reads. */
const TRANSCRIPT_MESSAGE_CHARS = 2_000
/** How much of a tool's output the summarizer sees. */
const TRANSCRIPT_TOOL_CHARS = 600

/** Opens the checkpoint system message, so it can be found and replaced. */
export const CHECKPOINT_SENTINEL = '<kleron_checkpoint>'
const CHECKPOINT_PREAMBLE =
  'Earlier turns of this conversation were compacted to save context. This summary stands in ' +
  'for them; the user can still see the full history. If a detail you need is missing, ask the ' +
  'user or re-read the file rather than guessing.'

/** The calibration a token estimate uses. */
export interface TokenBudget {
  /** The model's context window in tokens; undefined when unknown (nothing triggers). */
  contextLimit?: number
  /** Characters per token, calibrated from the provider's reported prompt size. */
  charsPerToken: number
  /** Characters every request carries besides the messages (the tool catalog). */
  overheadChars: number
}

// ── Estimates ────────────────────────────────────────────────────────────────

/** The characters one message adds to a request (images apart). */
export function messageChars(m: ChatMessage): number {
  let n = m.content.length + (m.thinking?.length ?? 0)
  for (const call of m.tool_calls ?? [])
    n += call.function.name.length + call.function.arguments.length
  if (m.reasoning_details) n += JSON.stringify(m.reasoning_details).length
  return n
}

/** Characters a request carries, the overhead included (images apart). */
export function requestChars(messages: readonly ChatMessage[], overheadChars = 0): number {
  return messages.reduce((n, m) => n + messageChars(m), overheadChars)
}

/** Estimated prompt tokens for `messages`. */
export function estimateHistoryTokens(
  messages: readonly ChatMessage[],
  budget: Pick<TokenBudget, 'charsPerToken' | 'overheadChars'>
): number {
  const images = messages.reduce((n, m) => n + (m.images?.length ?? 0), 0)
  const cpt = budget.charsPerToken > 0 ? budget.charsPerToken : CHARS_PER_TOKEN
  return Math.ceil(requestChars(messages, budget.overheadChars) / cpt) + images * IMAGE_TOKENS
}

/**
 * Characters per token from one request's size and the prompt tokens the
 * provider reported for it. Null outside sane bounds (code runs ~3, prose ~4):
 * a count that low or high means the report covers something else (a cached
 * prefix left out, images counted in), so the estimate keeps what it had.
 */
export function calibrateCharsPerToken(sentChars: number, promptTokens: number): number | null {
  if (sentChars <= 0 || promptTokens <= 0) return null
  const cpt = sentChars / promptTokens
  return cpt >= 2 && cpt <= 6 ? cpt : null
}

// ── Stage 1: tool-result pruning (a view) ────────────────────────────────────

/** The stub that replaces a pruned tool output. */
export function prunedToolStub(toolName: string, chars: number): string {
  return `[${toolName} output pruned (${chars} chars) — re-run the tool if you need it]`
}

function isPrunedStub(content: string): boolean {
  return content.startsWith('[') && content.includes(' output pruned (')
}

/**
 * A copy of `messages` with tool output older than the last `keepToolTurns`
 * tool rounds stubbed (only outputs over PRUNE_MIN_CHARS), and older tool
 * image turns reduced to their note. User turns, assistant prose and the
 * newest tool rounds are untouched; messages that don't change are shared.
 */
export function pruneToolResults(
  messages: readonly ChatMessage[],
  keepToolTurns: number
): ChatMessage[] {
  const keep = Math.max(1, Math.floor(keepToolTurns))
  const rounds: number[] = []
  messages.forEach((m, i) => {
    if (m.role === 'assistant' && m.tool_calls?.length) rounds.push(i)
  })
  const cutoff = rounds.length > keep ? rounds[rounds.length - keep] : 0
  return messages.map((m, i) => {
    if (i >= cutoff) return m
    if (m.role === 'tool' && m.content.length > PRUNE_MIN_CHARS && !isPrunedStub(m.content)) {
      return { ...m, content: prunedToolStub(m.tool_name || 'tool', m.content.length) }
    }
    if (m.role === 'user' && m.images?.length && m.content.startsWith(TOOL_IMAGES_PREFIX)) {
      return { role: 'user', content: `${m.content} (image omitted; pruned)` }
    }
    return m
  })
}

/**
 * The messages a request goes out with: pruned (Stage 1) once the estimate
 * reaches PRUNE_RATIO of the window, otherwise `messages` as they are.
 */
export function replayView(
  messages: ChatMessage[],
  budget: TokenBudget,
  keepToolTurns: number
): ChatMessage[] {
  if (!budget.contextLimit) return messages
  if (estimateHistoryTokens(messages, budget) < budget.contextLimit * PRUNE_RATIO) return messages
  return pruneToolResults(messages, keepToolTurns)
}

// ── Stage 2: rolling checkpoint ──────────────────────────────────────────────

export function isCheckpointMessage(m: ChatMessage): boolean {
  return m.role === 'system' && m.content.startsWith(CHECKPOINT_SENTINEL)
}

/** The system message a checkpoint summary rides in. */
export function checkpointMessage(summary: string): ChatMessage {
  return {
    role: 'system',
    content: `${CHECKPOINT_SENTINEL}\n${CHECKPOINT_PREAMBLE}\n\n${summary.trim()}`
  }
}

/** A checkpoint message's summary. */
export function checkpointSummaryOf(m: ChatMessage): string {
  const body = m.content.slice(CHECKPOINT_SENTINEL.length).trimStart()
  return (
    body.startsWith(CHECKPOINT_PREAMBLE) ? body.slice(CHECKPOINT_PREAMBLE.length) : body
  ).trim()
}

/** Swap the summary of the checkpoint in `messages`; false when it has none. */
export function replaceCheckpointSummary(messages: ChatMessage[], summary: string): boolean {
  const at = messages.findIndex(isCheckpointMessage)
  if (at < 0) return false
  messages[at] = checkpointMessage(summary)
  return true
}

/** Where a checkpoint folds: `[start, tailStart)` becomes the summary. */
export interface FoldPlan {
  start: number
  tailStart: number
}

/**
 * Which messages a checkpoint folds, or null when there is nothing to fold.
 * The tail kept verbatim starts at a user turn (so no tool exchange is split)
 * and holds at least `minKeepTurns` user turns, more while it stays within
 * TAIL_RATIO of the window. At least one user turn is always folded.
 */
export function planCheckpoint(
  messages: readonly ChatMessage[],
  isUserTurn: (m: ChatMessage) => boolean,
  budget: TokenBudget,
  minKeepTurns: number
): FoldPlan | null {
  const start = messages[0]?.role === 'system' && !isCheckpointMessage(messages[0]) ? 1 : 0
  const turns: number[] = []
  for (let i = start; i < messages.length; i++) if (isUserTurn(messages[i])) turns.push(i)
  const keepMin = Math.max(1, minKeepTurns)
  if (turns.length <= keepMin) return null
  let k = turns.length - keepMin
  const tailBudget = budget.contextLimit ? budget.contextLimit * TAIL_RATIO : 0
  while (k > 1) {
    const tail = estimateHistoryTokens(messages.slice(turns[k - 1]), {
      ...budget,
      overheadChars: 0
    })
    if (tail > tailBudget) break
    k--
  }
  const tailStart = turns[k]
  const foldsTalk = messages.slice(start, tailStart).some((m) => m.role !== 'system')
  return foldsTalk ? { start, tailStart } : null
}

/** The folded messages as the summarizer reads them, and the summary they already carried. */
export function foldTranscript(fold: readonly ChatMessage[]): {
  previousSummary?: string
  transcript: string
} {
  let previousSummary: string | undefined
  const lines: { who: string; content: string }[] = []
  for (const m of fold) {
    if (m.role === 'system') {
      if (isCheckpointMessage(m)) previousSummary = checkpointSummaryOf(m)
      continue
    }
    if (m.role === 'user') {
      if (!m.content.startsWith(TOOL_IMAGES_PREFIX)) lines.push({ who: 'User', content: m.content })
      continue
    }
    if (m.role === 'tool') {
      const name = m.tool_name || 'tool'
      lines.push({
        who: `Tool (${name})`,
        content: clipTranscriptText(m.content, TRANSCRIPT_TOOL_CHARS)
      })
      continue
    }
    const calls = (m.tool_calls ?? []).map(
      (c) => `[called ${c.function.name} ${clipTranscriptText(c.function.arguments, 200)}]`
    )
    lines.push({ who: 'Agent', content: [m.content.trim(), ...calls].filter(Boolean).join('\n') })
  }
  const transcript = formatTranscript(lines, {
    speaker: (l) => l.who,
    maxChars: TRANSCRIPT_MESSAGE_CHARS
  })
  return { ...(previousSummary && { previousSummary }), transcript }
}

/** Keep the newest part of a transcript that fits `maxChars`. */
function clipTranscriptHead(transcript: string, maxChars: number): string {
  if (transcript.length <= maxChars) return transcript
  const cut = transcript.indexOf('\n\n', transcript.length - maxChars)
  return `[…older turns omitted…]\n\n${transcript.slice(cut < 0 ? transcript.length - maxChars : cut + 2)}`
}

/** The prompt that turns folded turns into a checkpoint summary. */
export function checkpointPrompt(input: {
  transcript: string
  previousSummary?: string
  focus?: string
  maxTranscriptChars: number
}): string {
  const parts = [
    'You compact the context of a conversation between a developer and an AI coding agent. ' +
      'The agent will continue the conversation from your summary alone, so keep everything it needs ' +
      'to carry on and drop everything it does not.',
    'Write tight markdown with exactly these sections, leaving a section out only when it has nothing:',
    '## Goal\n## Decisions & Constraints\n## Files & Symbols Touched\n## Open State / Next Steps',
    'Keep exact file paths, symbol names, commands, error messages and numbers. ' +
      'Drop greetings, abandoned attempts and raw tool output. No preamble, no closing remarks.'
  ]
  if (input.focus?.trim()) {
    parts.push(`The user asked the summary to focus on: ${input.focus.trim()}`)
  }
  if (input.previousSummary) {
    parts.push(
      'An earlier summary already stands in for the start of the conversation. Fold it in; do not lose what it says:',
      '--- earlier summary ---',
      input.previousSummary
    )
  }
  parts.push(
    '--- conversation to compact ---',
    clipTranscriptHead(input.transcript, input.maxTranscriptChars)
  )
  return parts.join('\n\n')
}

/**
 * The deterministic stand-in when no model answers: the earlier summary, the
 * user's asks and the files the folded turns mention (the distill digest).
 */
export function plainDigest(fold: readonly ChatMessage[], previousSummary?: string): string {
  const messages: DistillMessage[] = fold
    .filter((m) => m.role !== 'system' && !m.content.startsWith(TOOL_IMAGES_PREFIX))
    .map((m, i) => ({
      id: String(i),
      role: m.role === 'user' ? 'user' : 'agent',
      content: m.content
    }))
  return plainDistill(messages, previousSummary)
}

/** Fold `[start, tailStart)` into one checkpoint message, in place. Plan-mode messages stay. */
export function applyCheckpoint(messages: ChatMessage[], plan: FoldPlan, summary: string): void {
  const fold = messages.slice(plan.start, plan.tailStart)
  const kept = fold.filter((m) => m.role === 'system' && !isCheckpointMessage(m))
  messages.splice(plan.start, plan.tailStart - plan.start, checkpointMessage(summary), ...kept)
}

/** What a checkpoint run needs from outside: a model, and the store. */
export interface CheckpointDeps {
  /** One summarizer call; null (or a throw) falls back to the plain digest. */
  summarize(prompt: string): Promise<{ text: string; model: string } | null>
  /**
   * Store the checkpoint as covering everything before `tailTurn` (the first
   * user turn kept). Returns its id, or null when it couldn't be stored.
   */
  persist(input: {
    tailTurn: ChatMessage
    summary: string
    trigger: CompactionTrigger
    preTokens: number
    postTokens: number
    model?: string
  }): string | null
}

export type CheckpointOutcome =
  | { status: 'skipped'; reason: string }
  | {
      status: 'done'
      summary: string
      preTokens: number
      postTokens: number
      checkpointId?: string
      model?: string
      /** No model answered; the plain digest stands in. */
      fallback: boolean
    }

export interface CheckpointRun {
  messages: ChatMessage[]
  isUserTurn(m: ChatMessage): boolean
  budget: TokenBudget
  trigger: CompactionTrigger
  focus?: string
  /** User turns the tail keeps at least (2 for auto, 1 for a manual compact). */
  minKeepTurns: number
  /** Called once a fold is planned, before the model call (emit `started`). */
  onStart?(): void
}

/**
 * Plan, summarize, store and apply one checkpoint. The history may change
 * while the summarizer runs (a plan-mode switch), so the fold is found again
 * by its boundary message before it is applied.
 */
export async function runCheckpoint(
  run: CheckpointRun,
  deps: CheckpointDeps
): Promise<CheckpointOutcome> {
  const { messages, budget } = run
  const plan = planCheckpoint(messages, run.isUserTurn, budget, run.minKeepTurns)
  if (!plan) return { status: 'skipped', reason: 'There are no older turns to compact yet.' }
  run.onStart?.()
  const tailTurn = messages[plan.tailStart]
  const preTokens = estimateHistoryTokens(messages, budget)
  const fold = messages.slice(plan.start, plan.tailStart)
  const { previousSummary, transcript } = foldTranscript(fold)
  const maxTranscriptChars = budget.contextLimit
    ? Math.min(
        80_000,
        Math.max(8_000, Math.floor(budget.contextLimit * budget.charsPerToken * 0.5))
      )
    : 60_000
  const prompt = checkpointPrompt({
    transcript,
    previousSummary,
    focus: run.focus,
    maxTranscriptChars
  })

  const done = await deps.summarize(prompt).catch((err: unknown) => {
    console.warn('[http-agentic] checkpoint summary failed; using the plain digest', err)
    return null
  })
  const summary = done?.text.trim() || plainDigest(fold, previousSummary)

  const tailStart = messages.indexOf(tailTurn)
  if (tailStart < 0)
    return { status: 'skipped', reason: 'The conversation changed while compacting.' }
  const at = { start: plan.start, tailStart }
  const after = [...messages]
  applyCheckpoint(after, at, summary)
  const postTokens = estimateHistoryTokens(after, budget)
  const checkpointId = deps.persist({
    tailTurn,
    summary,
    trigger: run.trigger,
    preTokens,
    postTokens,
    ...(done && { model: done.model })
  })
  messages.splice(0, messages.length, ...after)
  return {
    status: 'done',
    summary,
    preTokens,
    postTokens,
    ...(checkpointId && { checkpointId }),
    ...(done && { model: done.model }),
    fallback: !done
  }
}

// ── Resume hydration ─────────────────────────────────────────────────────────

/** What hydration reads of a stored chat message. */
export interface StoredChatMessage {
  id: string
  role: ChatMessageRole
  content: string
  parts?: readonly ChatMessagePart[]
  agentBrand?: string | null
  agentLabel?: string | null
  unfinished?: true
}

export interface HydrateHistoryOptions {
  /**
   * Formatter used for non-HTTP assistant turns carrying structured parts
   * (spec-mid-chat-agent-handoff AH6). Defaults to `formatHandoffMessage`.
   */
  formatAssistantMessage?: (msg: StoredChatMessage, opts?: HandoffFormatOptions) => string
}

/** A hydrated user turn and the stored message it came from. */
export interface HydratedHistory {
  messages: ChatMessage[]
  /** Each user turn's stored message id (checkpoints point at stored ids). */
  userTurnIds: Map<ChatMessage, string>
}

function isNonHttpAssistant(m: StoredChatMessage): boolean {
  if (m.role !== 'agent') return false
  if (!m.agentBrand) return true
  return !(isAgentBrand(m.agentBrand) && isHttpAgenticBrand(m.agentBrand))
}

/**
 * Rebuild a session's talk from the stored chat (CC6, AH6): the latest
 * checkpoint's summary, then the user and agent messages after the one it
 * covers up to. A trailing unanswered user message is left off: it is the turn
 * being sent now. Neighbouring messages of one role merge, so roles alternate
 * as providers expect. Assistant turns produced by non-HTTP brands replay their
 * structured parts (tools, diffs, plans, artifacts) through the shared handoff
 * part formatter so CLI → HTTP → CLI switches keep full workspace awareness.
 */
export function hydrateHistory(
  stored: readonly StoredChatMessage[],
  checkpoint?: { upToMessageId: string; summary: string } | null,
  opts?: HydrateHistoryOptions
): HydratedHistory {
  const at = checkpoint ? stored.findIndex((m) => m.id === checkpoint.upToMessageId) : -1
  const after = at >= 0 ? stored.slice(at + 1) : stored
  const messages: ChatMessage[] = at >= 0 ? [checkpointMessage(checkpoint!.summary)] : []
  const userTurnIds = new Map<ChatMessage, string>()
  const formatAssistant = opts?.formatAssistantMessage ?? formatHandoffMessage
  const latestPlanKey = findLatestPlanKey(after)

  for (const m of after) {
    if (m.role === 'system' || m.unfinished) continue
    const usePartFormatter = Boolean(m.parts?.length && isNonHttpAssistant(m))
    const text = usePartFormatter ? formatAssistant(m, { latestPlanKey }) : m.content
    if (!text.trim()) continue
    const role = m.role === 'user' ? 'user' : 'assistant'
    const last = messages.at(-1)
    if (last && last.role === role) {
      last.content = `${last.content}\n\n${text}`
      continue
    }
    const msg: ChatMessage = { role, content: text }
    messages.push(msg)
    if (role === 'user') userTurnIds.set(msg, m.id)
  }
  while (messages.at(-1)?.role === 'user') {
    const dropped = messages.pop()!
    userTurnIds.delete(dropped)
  }
  return { messages, userTurnIds }
}
