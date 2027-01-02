// Read-only: a chat may read the other chats in its Chat Group, its parent and its spin-offs, all
// within its own DB (space or Hub). Never reads across spaces, or an unrelated chat in the same
// space.

import { z } from 'zod'
import type { ChatMessagePart } from '../../shared/chat'
import type { Conversation, PersistedChatMessage } from '../../shared/chatDb'
import { STOP_MARKER_PREFIX } from '../../shared/chatStopMarker'
import {
  countConversationMessages,
  getConversation,
  getGroup,
  getMessagesByConversation,
  hasPeekableConversations,
  listPeekableConversations,
  type PeekRelation
} from '../services/ChatDatabase'
import { SCRATCH_PROJECT_KEY } from '../services/chatDbRouting'
import { chatGroupDbKey } from './chatGroups'
import { defineTool, errMessage, textResult } from './core'
import { gateChatPeek } from './gate'

const DEFAULT_LIST_LIMIT = 20
const MAX_LIST_LIMIT = 50
const DEFAULT_TAIL_MESSAGES = 12
const MAX_TAIL_MESSAGES = 100
const DEFAULT_MAX_CHARS = 16_000
const MIN_MAX_CHARS = 200
const MAX_MAX_CHARS = 64_000

const MAX_TOOL_OUTPUT_PREVIEW_CHARS = 400
const MAX_PART_PREVIEW_CHARS = 400
const MAX_ERROR_PREVIEW_CHARS = 600
const MAX_TOOLS_PER_TURN = 20

/** Strip inline base64 data URIs or massive base64 runs so binary payloads never flood context. */
const DATA_URI_BASE64_RE = /data:[^;\s]+;base64,[A-Za-z0-9+/=]{128,}/g
const RAW_BASE64_BLOB_RE = /[A-Za-z0-9+/]{512,}={0,2}/g

export interface PeekToolSummary {
  toolName?: string
  summary?: string
  filePath?: string
  isError?: boolean
  exitCode?: number
  outputPreview?: string
}

export interface PeekTurn {
  id: string
  role: 'user' | 'assistant' | 'system'
  timestamp: string
  text: string
  tools?: PeekToolSummary[]
  omittedTools?: number
}

/**
 * True when the calling conversation has anything `kleron_chat_peek` can read: a
 * Chat Group, a parent it was spun off from, or a spin-off. Gates the tool.
 */
export function isConversationPeekable(opts: {
  conversationId?: string
  hub?: boolean
  root?: string | null
}): boolean {
  if (!opts.conversationId) return false
  const dbKey = opts.hub ? SCRATCH_PROJECT_KEY : opts.root
  if (!dbKey) return false
  try {
    return hasPeekableConversations(dbKey, opts.conversationId)
  } catch {
    // DB unavailable (early boot or partial test mocks): nothing to peek at
    return false
  }
}

/** How `target` relates to `caller` for peeking, or null when `caller` may not read it. */
export function peekRelation(caller: Conversation, target: Conversation): PeekRelation | null {
  if (target.id === caller.id) return null
  if (caller.handoffFromId && target.id === caller.handoffFromId) return 'parent'
  if (target.handoffFromId === caller.id) return 'spin-off'
  if (caller.groupId && target.groupId === caller.groupId) return 'group'
  return null
}

function clipInline(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const keep = Math.max(1, maxChars - 1)
  return `${text.slice(0, keep).trimEnd()}…`
}

function sanitizeText(raw: string): string {
  return raw
    .replace(DATA_URI_BASE64_RE, '[base64 data omitted]')
    .replace(RAW_BASE64_BLOB_RE, '[binary/base64 blob omitted]')
}

function summarizePartText(part: ChatMessagePart): string | null {
  switch (part.type) {
    case 'text':
      return sanitizeText(part.text)
    case 'thinking':
      // Omit raw internal reasoning blocks to keep peek output token-efficient.
      return null
    case 'error':
      return `[error] ${clipInline(sanitizeText(part.text), MAX_ERROR_PREVIEW_CHARS)}`
    case 'image':
      return `[image: ${part.filename ?? part.mediaType}${part.caption ? ` — ${part.caption}` : ''}]`
    case 'kanban-card':
      return `[kanban card ${part.taskId}: ${part.title} (${part.status})]`
    case 'context-card':
      return `[pinned ${part.cardType}: ${part.title}${part.filePath ? ` (${part.filePath})` : ''}]`
    case 'diff-card': {
      const sample = part.files
        .slice(0, 5)
        .map((f) => f.filePath)
        .join(', ')
      const more = part.files.length > 5 ? ', …' : ''
      return `[diff: ${part.files.length} file(s)${sample ? ` (${sample}${more})` : ''}]`
    }
    case 'plan':
      return `[plan (${part.status})]: ${clipInline(sanitizeText(part.content), MAX_PART_PREVIEW_CHARS)}`
    case 'artifact':
      return `[artifact ${part.artifactType} v${part.version}: ${part.title}]`
    case 'multiple-choice':
      return `[question: ${part.choices.length} choices${part.selectedKey ? `, selected=${part.selectedKey}` : ''}]`
    case 'binary-choice':
      return `[choice${part.selectedKey ? `: ${part.selectedKey}` : ''}]`
    case 'verify-stuck':
      return `[verify stuck]`
    case 'cut-off':
      return `[turn cut off: ${part.reason}]`
    case 'auto-continue':
      return '[sent by Kleron]'
    case 'squad-job-line':
      return `[squad job: ${part.line.title}]`
    case 'squad-route':
      return `[squad route: ${clipInline(sanitizeText(part.text), MAX_PART_PREVIEW_CHARS)}]`
    case 'squad-reaction':
      return `[reaction: ${part.reaction}]`
    case 'squad-ask-answer':
      return `[squad answer (${part.action}): ${clipInline(sanitizeText(part.context), MAX_PART_PREVIEW_CHARS)}]`
    case 'squad-job-link':
      return `[job chat: ${part.title}]`
    case 'compaction-divider': {
      const tokens =
        part.preTokens != null && part.postTokens != null
          ? ` ${part.preTokens} → ${part.postTokens} tokens`
          : ''
      return `[context compacted (${part.trigger})${tokens}]`
    }
    case 'handoff-link':
      return `[continued ${part.direction === 'from' ? 'from' : 'in'}: ${part.conversationTitle}]`
    case 'handoff-divider':
      return `[handed off from ${part.fromAgentLabel} to ${part.toAgentLabel} (${part.mode}, ${part.turnsIncluded} turns)]`
    case 'tool-use':
    case 'tool-result':
      return null
  }
}

function summarizeMessage(msg: PersistedChatMessage): PeekTurn {
  const role: PeekTurn['role'] =
    msg.role === 'agent' ? 'assistant' : msg.role === 'user' ? 'user' : 'system'

  const textChunks: string[] = []
  const tools: PeekToolSummary[] = []
  const toolsByCallId = new Map<string, PeekToolSummary>()

  if (role === 'user') {
    const primary = sanitizeText((msg.displayContent || msg.content).trim())
    if (primary) textChunks.push(primary)
    for (const part of msg.parts) {
      if (part.type === 'text') continue
      const summary = summarizePartText(part)
      if (summary) textChunks.push(summary)
    }
  } else if (msg.parts.length > 0) {
    for (const part of msg.parts) {
      if (part.type === 'tool-use') {
        // Strip raw `toolInput` payloads; keep only concise metadata.
        const entry: PeekToolSummary = {
          toolName: part.toolName,
          summary: clipInline(sanitizeText(part.summary), MAX_PART_PREVIEW_CHARS),
          ...(part.filePath ? { filePath: part.filePath } : {})
        }
        tools.push(entry)
        if (part.callId) toolsByCallId.set(part.callId, entry)
        continue
      }
      if (part.type === 'tool-result') {
        const preview = clipInline(
          sanitizeText(part.content).replace(/\s+/g, ' ').trim(),
          MAX_TOOL_OUTPUT_PREVIEW_CHARS
        )
        const matched = part.callId ? toolsByCallId.get(part.callId) : undefined
        if (matched) {
          if (part.isError) matched.isError = true
          if (part.exitCode !== undefined) matched.exitCode = part.exitCode
          if (preview) matched.outputPreview = preview
        } else {
          tools.push({
            ...(part.sourceSummary
              ? { summary: clipInline(sanitizeText(part.sourceSummary), MAX_PART_PREVIEW_CHARS) }
              : {}),
            ...(part.isError ? { isError: true } : {}),
            ...(part.exitCode !== undefined ? { exitCode: part.exitCode } : {}),
            ...(preview ? { outputPreview: preview } : {})
          })
        }
        continue
      }
      const summary = summarizePartText(part)
      if (summary && summary.trim()) textChunks.push(summary.trim())
    }
    if (textChunks.length === 0 && tools.length === 0 && msg.content.trim()) {
      textChunks.push(sanitizeText(msg.content.trim()))
    }
  } else if (msg.content.trim()) {
    textChunks.push(sanitizeText(msg.content.trim()))
  }

  let boundedTools = tools
  let omittedTools = 0
  if (tools.length > MAX_TOOLS_PER_TURN) {
    omittedTools = tools.length - MAX_TOOLS_PER_TURN
    boundedTools = tools.slice(-MAX_TOOLS_PER_TURN)
  }

  return {
    id: msg.id,
    role,
    timestamp: msg.timestamp,
    text: textChunks.join('\n\n'),
    ...(boundedTools.length > 0 ? { tools: boundedTools } : {}),
    ...(omittedTools > 0 ? { omittedTools } : {})
  }
}

function estimateTurnChars(turn: PeekTurn): number {
  let chars = turn.text.length + turn.role.length + turn.timestamp.length + 24
  if (turn.tools) {
    for (const tool of turn.tools) {
      chars +=
        (tool.toolName?.length ?? 0) +
        (tool.summary?.length ?? 0) +
        (tool.filePath?.length ?? 0) +
        (tool.outputPreview?.length ?? 0) +
        20
    }
  }
  return chars
}

function clipSingleTurnToBudget(turn: PeekTurn, budget: number): PeekTurn {
  const overhead = turn.role.length + turn.timestamp.length + 32
  const available = Math.max(40, budget - overhead)
  // Keep text first, then fit as much tool summary as remains.
  if (turn.text.length >= available) {
    return {
      id: turn.id,
      role: turn.role,
      timestamp: turn.timestamp,
      text: clipInline(turn.text, available),
      ...(turn.tools && turn.tools.length > 0
        ? { omittedTools: turn.tools.length + (turn.omittedTools ?? 0) }
        : {})
    }
  }

  let remaining = available - turn.text.length
  const keptTools: PeekToolSummary[] = []
  let omitted = turn.omittedTools ?? 0
  if (turn.tools) {
    for (let i = turn.tools.length - 1; i >= 0; i--) {
      const tool = turn.tools[i]
      const cost =
        (tool.toolName?.length ?? 0) +
        (tool.summary?.length ?? 0) +
        (tool.filePath?.length ?? 0) +
        (tool.outputPreview?.length ?? 0) +
        20
      if (cost <= remaining) {
        keptTools.push(tool)
        remaining -= cost
      } else {
        omitted++
      }
    }
    keptTools.reverse()
  }

  return {
    id: turn.id,
    role: turn.role,
    timestamp: turn.timestamp,
    text: turn.text,
    ...(keptTools.length > 0 ? { tools: keptTools } : {}),
    ...(omitted > 0 ? { omittedTools: omitted } : {})
  }
}

/** Read the last `tailCount` non-marker messages using cursor pagination (never loads entire history). */
function readTailMessages(
  dbKey: string,
  conversationId: string,
  tailCount: number
): PersistedChatMessage[] {
  const collected: PersistedChatMessage[] = []
  let beforeSortOrder: number | undefined
  let beforeRowId: number | undefined

  while (collected.length < tailCount) {
    const needed = tailCount - collected.length
    const page = getMessagesByConversation(dbKey, conversationId, {
      limit: needed + 6,
      beforeSortOrder,
      beforeRowId,
      unfinished: true
    })
    if (page.messages.length === 0) break

    const nonMarkers = page.messages.filter((m) => !m.content.startsWith(STOP_MARKER_PREFIX))
    collected.unshift(...nonMarkers)

    if (!page.hasMore || page.nextBeforeSortOrder === null) break
    beforeSortOrder = page.nextBeforeSortOrder
    beforeRowId = page.nextBeforeRowId ?? undefined
  }

  return collected.length > tailCount ? collected.slice(-tailCount) : collected
}

export const chatPeek = defineTool({
  name: 'kleron_chat_peek',
  description:
    'Read-only look at chats related to this one: the chat it was spun off from (`parent`), ' +
    'chats spun off from it (`spin-off`), and other chats in its Chat Group (`group`). ' +
    'Any other chat, and any chat in another space, is rejected.\n' +
    '- `action: "list"`: list related chats with relation, title, timestamps, first user ' +
    'prompt preview, message count, and status.\n' +
    '- `action: "read"`: read bounded, token-efficient tail turns from one related chat ' +
    '(`tailMessages`, `maxChars`, stripping raw tool blobs and binary data).',
  inputSchema: {
    action: z
      .enum(['list', 'read'])
      .describe("Action: 'list' related chats, or 'read' one of them"),
    limit: z
      .number()
      .int()
      .min(1)
      .max(MAX_LIST_LIMIT)
      .optional()
      .describe(
        `For action='list': max related chats to return (default ${DEFAULT_LIST_LIMIT}, max ${MAX_LIST_LIMIT})`
      ),
    conversationId: z
      .string()
      .min(1)
      .optional()
      .describe("For action='read': target conversation id (from action='list')"),
    tailMessages: z
      .number()
      .int()
      .min(1)
      .max(MAX_TAIL_MESSAGES)
      .optional()
      .describe(
        `For action='read': max recent messages from the tail (default ${DEFAULT_TAIL_MESSAGES}, max ${MAX_TAIL_MESSAGES})`
      ),
    maxChars: z
      .number()
      .int()
      .min(MIN_MAX_CHARS)
      .max(MAX_MAX_CHARS)
      .optional()
      .describe(
        `For action='read': max total character budget across returned turns (default ${DEFAULT_MAX_CHARS}, max ${MAX_MAX_CHARS})`
      )
  },
  gate: gateChatPeek,
  async handler({ action, limit, conversationId, tailMessages, maxChars }, ctx) {
    const dbKey = chatGroupDbKey(ctx)
    if (!dbKey) {
      return textResult('No project is open — chat peeking is unavailable.', true)
    }
    if (!ctx.conversationId) {
      return textResult('Cannot peek at chats: no conversationId in tool context.', true)
    }

    try {
      const caller = getConversation(dbKey, ctx.conversationId)
      if (!caller) {
        return textResult('Cannot peek at chats: this conversation was not found.', true)
      }

      if (action === 'list') {
        const group = caller.groupId ? getGroup(dbKey, caller.groupId) : null
        const boundedLimit = Math.max(
          1,
          Math.min(MAX_LIST_LIMIT, Math.floor(limit ?? DEFAULT_LIST_LIMIT))
        )
        const { conversations, total, truncated } = listPeekableConversations(
          dbKey,
          ctx.conversationId,
          boundedLimit
        )
        return textResult(
          JSON.stringify({
            groupId: caller.groupId ?? null,
            groupName: group?.name ?? null,
            conversations: conversations.map((c) => ({
              id: c.id,
              relation: c.relation,
              title: c.title,
              createdAt: c.createdAt,
              updatedAt: c.updatedAt,
              firstUserPromptPreview: c.firstUserPromptPreview,
              messageCount: c.messageCount,
              status: c.status,
              ...(c.spinOffSource ? { spinOffSource: c.spinOffSource } : {})
            })),
            total,
            truncated
          })
        )
      }

      const targetId = conversationId?.trim()
      if (!targetId) {
        return textResult("conversationId is required when action is 'read'.", true)
      }

      const target = getConversation(dbKey, targetId)
      const relation = target ? peekRelation(caller, target) : null
      if (!target || !relation) {
        return textResult(
          'Access denied: that chat is not this chat’s parent, one of its spin-offs, or in its Chat Group.',
          true
        )
      }

      const tailLimit = Math.max(
        1,
        Math.min(MAX_TAIL_MESSAGES, Math.floor(tailMessages ?? DEFAULT_TAIL_MESSAGES))
      )
      const charBudget = Math.max(
        MIN_MAX_CHARS,
        Math.min(MAX_MAX_CHARS, Math.floor(maxChars ?? DEFAULT_MAX_CHARS))
      )

      const totalMessages = countConversationMessages(dbKey, target.id)
      const rawTail = readTailMessages(dbKey, target.id, tailLimit)
      const summarized = rawTail.map(summarizeMessage)

      const keptReversed: PeekTurn[] = []
      let usedChars = 0
      let truncatedByChars = false

      for (let i = summarized.length - 1; i >= 0; i--) {
        const turn = summarized[i]
        const size = estimateTurnChars(turn)
        if (usedChars + size <= charBudget) {
          keptReversed.push(turn)
          usedChars += size
        } else if (keptReversed.length === 0) {
          keptReversed.push(clipSingleTurnToBudget(turn, charBudget))
          truncatedByChars = true
          break
        } else {
          truncatedByChars = true
          break
        }
      }

      const turns = keptReversed.reverse()
      const truncated = truncatedByChars || totalMessages > rawTail.length

      return textResult(
        JSON.stringify({
          conversation: {
            id: target.id,
            title: target.title,
            relation,
            groupId: target.groupId ?? null,
            createdAt: target.createdAt,
            updatedAt: target.updatedAt,
            ...(target.handoffFromId ? { handoffFromId: target.handoffFromId } : {}),
            ...(target.spinOffSource ? { spinOffSource: target.spinOffSource } : {})
          },
          turns,
          totalMessages,
          returnedMessages: turns.length,
          truncated
        })
      )
    } catch (err) {
      // surfaced: becomes the tool's error result
      return textResult(errMessage(err), true)
    }
  }
})
