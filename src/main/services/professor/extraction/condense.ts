// ---------------------------------------------------------------------------
// Transcript condenser (WS5-6 / AX1) — pure, electron-free.
// ---------------------------------------------------------------------------
// Flattens persisted chat messages + message_parts into a compact, budget-
// trimmed transcript for the extraction prompt. Mirrors the condensing
// heuristics sketched in docs/specs/professor.md §1: keep user intent verbatim
// (truncated) and final agent text per turn; summarise tool-use to one line;
// drop raw tool-result payloads and thinking; cap diff-card patches. This is a
// focused subset of the (unbuilt) SessionDigestService — enough to feed the
// extractor without shipping every raw patch into the prompt.
// ---------------------------------------------------------------------------

import type { PersistedChatMessage } from '../../../../shared/chatDb'
import type { ChatMessagePart } from '../../../../renderer/src/types/chat'
import { EXTRACTION_DEFAULTS } from './types'

export interface CondensedTranscript {
  /** The rendered transcript, or '' when there is nothing worth extracting. */
  text: string
  /** Number of user turns represented (drives the min-messages floor). */
  userMessageCount: number
  /** Whether any agent produced substantive text/plan/edit content. */
  hasAgentContent: boolean
}

interface CondenseOptions {
  transcriptCharBudget?: number
  maxUserMessageChars?: number
  maxAgentMessageChars?: number
  maxPatchLines?: number
}

function truncate(text: string, max: number): string {
  const trimmed = text.trim()
  if (trimmed.length <= max) return trimmed
  return `${trimmed.slice(0, max).trimEnd()}\n… (truncated)`
}

function capPatch(patch: string, maxLines: number): string {
  const lines = patch.split('\n')
  if (lines.length <= maxLines) return patch.trimEnd()
  return `${lines.slice(0, maxLines).join('\n')}\n… (patch truncated, ${lines.length - maxLines} more lines)`
}

/** Render one agent message's parts into transcript lines. Returns null when empty. */
function renderAgentParts(
  parts: ChatMessagePart[],
  fallbackContent: string,
  opts: Required<CondenseOptions>
): string | null {
  const textChunks: string[] = []
  const toolLines: string[] = []
  const planChunks: string[] = []
  const fileLines: string[] = []

  for (const part of parts) {
    switch (part.type) {
      case 'text':
        if (part.text.trim()) textChunks.push(part.text.trim())
        break
      case 'tool-use': {
        const label = part.filePath ? `${part.toolName} → ${part.filePath}` : part.toolName
        toolLines.push(`- [tool] ${label}: ${part.summary}`.trim())
        break
      }
      case 'plan':
        if (part.content.trim()) planChunks.push(part.content.trim())
        break
      case 'diff-card':
        for (const file of part.files) {
          fileLines.push(`- ${file.filePath} (+${file.additions}/-${file.deletions})`)
          if (file.patch.trim()) {
            fileLines.push('```diff', capPatch(file.patch, opts.maxPatchLines), '```')
          }
        }
        break
      // thinking, tool-result, multiple-choice, binary-choice, error → dropped.
      default:
        break
    }
  }

  const sections: string[] = []
  const text = textChunks.join('\n\n') || (parts.length === 0 ? fallbackContent.trim() : '')
  if (text) sections.push(truncate(text, opts.maxAgentMessageChars))
  if (planChunks.length)
    sections.push(`Plan:\n${truncate(planChunks.join('\n\n'), opts.maxAgentMessageChars)}`)
  if (toolLines.length) sections.push(toolLines.join('\n'))
  if (fileLines.length) sections.push(`Changes:\n${fileLines.join('\n')}`)

  const body = sections.join('\n\n').trim()
  return body ? body : null
}

/** Render one user message — intent is high-signal, kept verbatim but truncated. */
function renderUserMessage(message: PersistedChatMessage, maxChars: number): string | null {
  const fromParts = message.parts
    .filter((p): p is Extract<ChatMessagePart, { type: 'text' }> => p.type === 'text')
    .map((p) => p.text)
    .join('\n\n')
  const text = (fromParts || message.content).trim()
  return text ? truncate(text, maxChars) : null
}

/**
 * Condense a run of chat messages into a transcript block. Messages are assumed
 * to already be filtered to the range being extracted (i.e. past the watermark)
 * and ordered by `sortOrder` ascending.
 */
export function condenseTranscript(
  messages: PersistedChatMessage[],
  options: CondenseOptions = {}
): CondensedTranscript {
  const opts: Required<CondenseOptions> = {
    transcriptCharBudget: options.transcriptCharBudget ?? EXTRACTION_DEFAULTS.transcriptCharBudget,
    maxUserMessageChars: options.maxUserMessageChars ?? EXTRACTION_DEFAULTS.maxUserMessageChars,
    maxAgentMessageChars: options.maxAgentMessageChars ?? EXTRACTION_DEFAULTS.maxAgentMessageChars,
    maxPatchLines: options.maxPatchLines ?? EXTRACTION_DEFAULTS.maxPatchLines
  }

  const blocks: Array<{ role: 'user' | 'agent'; text: string }> = []
  let userMessageCount = 0
  let hasAgentContent = false

  for (const message of messages) {
    if (message.role === 'user') {
      const rendered = renderUserMessage(message, opts.maxUserMessageChars)
      if (rendered) {
        blocks.push({ role: 'user', text: rendered })
        userMessageCount++
      }
    } else if (message.role === 'agent') {
      const rendered = renderAgentParts(message.parts, message.content, opts)
      if (rendered) {
        blocks.push({ role: 'agent', text: rendered })
        hasAgentContent = true
      }
    }
    // system messages are skipped — no learning signal.
  }

  // Trim to budget: drop the OLDEST agent blocks first (user intent is worth
  // more than early agent chatter), then hard-truncate if still over.
  const render = (list: typeof blocks): string =>
    list.map((b) => `## ${b.role === 'user' ? 'User' : 'Agent'}\n${b.text}`).join('\n\n')

  const working = [...blocks]
  while (render(working).length > opts.transcriptCharBudget) {
    const oldestAgent = working.findIndex((b) => b.role === 'agent')
    if (oldestAgent === -1) break
    working.splice(oldestAgent, 1)
  }
  let text = render(working)
  if (text.length > opts.transcriptCharBudget) {
    text = `${text.slice(0, opts.transcriptCharBudget).trimEnd()}\n… (transcript truncated)`
  }

  return { text: text.trim(), userMessageCount, hasAgentContent }
}
