// Module-level helpers and constants shared by the chat store's modules (WS47-6).

import type { ChatMessage, ChatMessagePart, EffortLevel } from '../../types'
import type { AgentImageBlock } from '@shared/agentImages'
import {
  STREAM_TERMINAL_PREFIX,
  type ActiveTurnSnapshot,
  type StreamEvent
} from '@shared/streamEvents'
import { isAgentBrand } from '@shared/adapters/types'
import { AGENT_BRAND_LABELS } from '@shared/agentBrands'
import type { PersistedChatMessage } from '@shared/chatDb'

/**
 * What a running turn is doing now, read off its latest agent message: the
 * open tool call's summary, or thinking, or writing. "Working" until its
 * first part lands (or throughout, for a reply streamed without parts).
 */
export function turnStep(messages: readonly ChatMessage[]): string {
  const last = messages.at(-1)
  if (last?.role !== 'agent') return 'Working'
  // Parts only, never `content`: a computed reading this re-runs per part, not per token.
  const part = last.parts?.at(-1)
  if (!part) return 'Working'
  if (part.type === 'tool-use') return part.summary || part.toolName
  if (part.type === 'thinking') return 'Thinking'
  if (part.type === 'tool-result') return 'Reading the result'
  return 'Writing'
}

export interface SlashCommand {
  name: string
  description: string
  argumentHint?: string
  displayText?: string
  source: string
  /** When set, restricts this command to chats using the matching agent brand (e.g. `'claude'`, `'cursor'`). */
  brand?: string
}

/**
 * A user message composed while a turn was already running.
 *
 * The composer never disables, so anything typed mid-turn lands here instead of
 * being dropped. Queueing captures the *fully composed* agent prompt — context
 * cards are resolved at compose time — so a queued
 * message sends what the user had pinned when they hit Enter, not whatever the
 * context tray happens to hold when the queue eventually drains.
 *
 * Drains FIFO on turn completion, or jumps the queue via `pushQueued` (see
 * `takeQueued`), which interrupts the running turn first.
 */
export interface QueuedChatMessage {
  id: string
  /** Prompt handed to the agent — context/guidance prefixes already applied. */
  agentPrompt: string
  /** Raw text the user typed. Drives the queue chip and the prompt-history entry. */
  text: string
  /** Transcript-facing text (slash-command expansion, retry payloads, …). */
  displayContent: string
  /**
   * Inline image content blocks for vision-capable stream sessions (Claude).
   * Non-vision / non-Claude transports instead get a temp-file path baked into
   * `agentPrompt` and Read it, so this stays empty for them. Snapshotted at
   * compose time like everything else in the queued message.
   */
  imageBlocks?: AgentImageBlock[]
  /**
   * Parts rendered inline on the user's transcript bubble and persisted with
   * the message (images, kanban-card previews, …). Snapshotted at compose time
   * so they survive context-tray auto-dismiss.
   */
  parts?: ChatMessagePart[]
  queuedAt: string
}

export const STREAM_PREFIX = STREAM_TERMINAL_PREFIX

/**
 * Sentinel key for the "draft" conversation — the in-memory thread used by the
 * project-less welcome embed before `ensureConversation` assigns a real id.
 * Every Dockview ChatPanel is created with a durable conversation id, so this
 * bucket is no longer used for panels.
 */
export const DRAFT_KEY = '__draft__'

/** The title a chat has before anything names it. */
export const DEFAULT_CHAT_TITLE = 'New conversation'
/** The longest stored chat title, in characters. */
export const TITLE_MAX = 60

/**
 * A chat title cut to one line of at most `TITLE_MAX` characters. A longer
 * one breaks at the last word that fits and ends in an ellipsis. Wrapping
 * quotes (a model's habit) come off.
 */
export function clampTitle(raw: string): string {
  const line =
    raw
      .trim()
      .split(/\r?\n/)[0]
      ?.replace(/\s+/g, ' ')
      .replace(/^["'`]+|["'`]+$/g, '')
      .trim() ?? ''
  if (line.length <= TITLE_MAX) return line
  const cut = line.slice(0, TITLE_MAX - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > TITLE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

/** A draft bucket has no SQLite row — never persist composer selection to it. */
export function isDraftKey(key: string): boolean {
  return key === DRAFT_KEY
}

export const EFFORT_LEVELS = new Set<EffortLevel>([
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultracode'
])

export function parseEffort(raw: string | null | undefined): EffortLevel | null {
  if (!raw) return null
  return EFFORT_LEVELS.has(raw as EffortLevel) ? (raw as EffortLevel) : null
}

/** Whether a part is unchanged since it was saved. Nested values are replaced, never edited. */
export function samePart(a: ChatMessagePart, b: ChatMessagePart): boolean {
  const before = new Map(Object.entries(a))
  const now = Object.entries(b)
  return now.length === before.size && now.every(([key, value]) => before.get(key) === value)
}

const TOOL_CALLS: ReadonlySet<string> = new Set([
  'agent:tool-use',
  'agent:file-edit',
  'agent:shell-cmd'
])

/**
 * What to rebuild a running reply from after a reload. The journal has the whole turn, unless the
 * turn outgrew it; then `head` holds the saved parts up to the first tool call that both have, and
 * the journal goes on from there. With no such call the two may overlap, but nothing is lost.
 */
export function joinReplay(
  saved: readonly ChatMessagePart[],
  snapshot: Pick<ActiveTurnSnapshot, 'events' | 'truncated'>
): { head: ChatMessagePart[]; events: StreamEvent[] } {
  const { events, truncated } = snapshot
  if (!truncated) return { head: [], events }
  for (let i = 1; i < events.length; i++) {
    const { type, callId } = events[i]
    if (!callId || !TOOL_CALLS.has(type)) continue
    const at = saved.findIndex((p) => p.type === 'tool-use' && p.callId === callId)
    if (at !== -1) return { head: saved.slice(0, at), events: [events[0], ...events.slice(i)] }
  }
  return { head: [...saved], events }
}

/** A label that is only a brand's key or name ('claude', 'Codex'), not a model. */
export function isBareBrandName(label: string | undefined): boolean {
  const lower = label?.trim().toLowerCase()
  if (!lower) return false
  return Object.entries(AGENT_BRAND_LABELS).some(
    ([key, name]) => key === lower || name.toLowerCase() === lower
  )
}

export function toRuntimeMessage(p: PersistedChatMessage): ChatMessage {
  return {
    id: p.id,
    role: p.role,
    content: p.content,
    displayContent: p.displayContent ?? undefined,
    timestamp: p.timestamp,
    terminalId: p.terminalId ?? undefined,
    agentLabel: p.agentLabel ?? undefined,
    agentIcon: p.agentIcon ?? undefined,
    brand: p.agentBrand && isAgentBrand(p.agentBrand) ? p.agentBrand : undefined,
    model: p.agentModel ?? undefined,
    parts: p.parts.length ? p.parts : undefined
  }
}
