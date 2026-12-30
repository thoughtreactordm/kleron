// Where HTTP/Ollama compaction meets the chat database, the summarizer and diagnostics. Kept apart
// from compaction.ts so that file stays pure, and mocked in the session's tests.

import type { CompactionTrigger } from '../../../shared/streamEvents'
import type { CompactionCheckpoint } from '../../../shared/chatDb'
import { chatDbRouter } from '../../services/chatDbRouting'
import {
  getCompactionCheckpointById,
  getLatestCompactionCheckpoint,
  getMessagesByConversation,
  insertCompactionCheckpoint,
  updateCompactionCheckpoint
} from '../../services/ChatDatabase'
import { summarizeChat } from '../../services/chatSummarize'
import { getDiagnosticsLog } from '../../diagnostics/mainDiagnostics'
import type { StoredChatMessage } from './compaction'

/** Where a kept user turn sits in the stored chat. */
export interface UserTurnRef {
  /** The stored message it was hydrated from. */
  messageId?: string
  /** When it was sent (epoch ms): the stored row was written just before. */
  sentAt: number
}

function projectOf(conversationId: string): string | null {
  return chatDbRouter.projectFor(conversationId)
}

/**
 * The stored chat and its latest checkpoint, for resume hydration. Null when its space is gone.
 * With `beforeMessageId`, the chat as it was before that message.
 */
export function loadForResume(
  conversationId: string,
  beforeMessageId?: string
): {
  stored: StoredChatMessage[]
  checkpoint: CompactionCheckpoint | null
} | null {
  const project = projectOf(conversationId)
  if (!project) return null
  const all = getMessagesByConversation(project, conversationId)
  const cut = beforeMessageId ? all.findIndex((m) => m.id === beforeMessageId) : -1
  const stored = cut === -1 ? all : all.slice(0, cut)
  const checkpoint = getLatestCompactionCheckpoint(project, conversationId)
  // A checkpoint from after the cut sums up messages that are left out.
  const usable = checkpoint && stored.some((m) => m.id === checkpoint.upToMessageId)
  return { stored, checkpoint: usable ? checkpoint : null }
}

/**
 * Store a checkpoint covering every message before the stored row of
 * `tailTurn`. Returns its id, or null when the row can't be found (a chat the
 * store doesn't hold, such as an executor run) or the write fails.
 */
export function saveCheckpoint(
  conversationId: string,
  input: {
    tailTurn: UserTurnRef
    summary: string
    trigger: CompactionTrigger
    preTokens: number
    postTokens: number
    model?: string
  }
): string | null {
  const project = projectOf(conversationId)
  if (!project) return null
  try {
    const stored = getMessagesByConversation(project, conversationId)
    const { messageId, sentAt } = input.tailTurn
    let at = messageId ? stored.findIndex((m) => m.id === messageId) : -1
    if (at < 0) {
      // A live turn: the newest user row written before it was sent.
      at = stored.findLastIndex((m) => m.role === 'user' && Date.parse(m.timestamp) <= sentAt)
    }
    if (at <= 0) return null
    return insertCompactionCheckpoint(project, {
      conversationId,
      upToMessageId: stored[at - 1].id,
      summary: input.summary,
      trigger: input.trigger,
      preTokens: input.preTokens,
      postTokens: input.postTokens,
      model: input.model ?? null
    }).id
  } catch (err) {
    console.warn('[http-agentic] could not store a compaction checkpoint', err)
    return null
  }
}

/**
 * Change a checkpoint's summary (an edit from its divider). Null when it or
 * its chat's space is gone.
 */
export function editCheckpoint(
  conversationId: string,
  checkpointId: string,
  summary: string
): CompactionCheckpoint | null {
  const project = projectOf(conversationId)
  if (!project) return null
  const checkpoint = getCompactionCheckpointById(project, checkpointId)
  if (!checkpoint || checkpoint.conversationId !== conversationId) return null
  return updateCompactionCheckpoint(project, checkpointId, { summary })
}

/** The latest checkpoint's id for a chat, if any. */
export function latestCheckpointId(conversationId: string): string | null {
  const project = projectOf(conversationId)
  return project ? (getLatestCompactionCheckpoint(project, conversationId)?.id ?? null) : null
}

/** Summarize folded turns: on the chat's own Ollama model when local, else cheap then local tier. */
export function summarizeCheckpoint(
  prompt: string,
  localModel: string | undefined
): Promise<{ text: string; model: string } | null> {
  return summarizeChat({ job: 'chat-compaction', prompt, ...(localModel && { localModel }) })
}

/** One `compaction` diagnostics record per checkpoint phase. */
export function recordCheckpoint(
  level: 'info' | 'warn',
  msg: string,
  data: {
    conversationId: string
    brand: string
    trigger: CompactionTrigger
    phase: 'started' | 'completed' | 'failed' | 'skipped'
    preTokens?: number
    postTokens?: number
    fallback?: boolean
    error?: string
  }
): void {
  getDiagnosticsLog().record({
    src: 'main',
    level,
    tag: 'compaction',
    msg,
    data: { ...data, stage: 'checkpoint' }
  })
}
