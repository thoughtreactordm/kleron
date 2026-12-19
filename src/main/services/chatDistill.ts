import {
  distillPrompt,
  distillSlice,
  distillTranscript,
  parseDistillDraft,
  plainDistill,
  suggestWikiSlug,
  type ChatDistillDraft,
  type ChatDistillInput
} from '../../shared/chatDistill'
import {
  getCompactionCheckpointById,
  getConversation,
  getMessagesByConversation
} from './ChatDatabase'
import { summarizeChat } from './chatSummarize'
import { agentSessionService } from './AgentSessionService'
import { wikiService } from './WikiService'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'

/**
 * Draft a wiki doc from a chat, or from the part of it a compaction checkpoint
 * covers (spec-chat-compaction CC8). Never writes: the renderer previews the
 * draft and saves it through `wiki:create` / `wiki:update`.
 *
 * Model order: a chat running on a local Ollama model distills on that model;
 * otherwise the cheap tier, then the local tier. When nothing answers, the
 * plain digest stands in so the user still gets an editable draft.
 */
export async function distillChatToWiki(
  projectKey: string,
  input: ChatDistillInput
): Promise<ChatDistillDraft> {
  const conversation = getConversation(projectKey, input.conversationId)
  if (!conversation) throw new Error('That chat is gone.')
  const all = getMessagesByConversation(projectKey, input.conversationId)

  let upTo = input.dividerMessageId
  let checkpointSummary: string | undefined
  if (input.checkpointId) {
    const checkpoint = getCompactionCheckpointById(projectKey, input.checkpointId)
    if (checkpoint) {
      upTo ??= checkpoint.upToMessageId
      checkpointSummary = checkpoint.summary
    }
  }
  const slice = distillSlice(all, upTo)
  if (!checkpointSummary && input.dividerMessageId) {
    const divider = slice[slice.length - 1]
    const part = divider?.parts.find((p) => p.type === 'compaction-divider')
    if (part?.type === 'compaction-divider') checkpointSummary = part.summary
  }
  const transcript = distillTranscript(slice)
  if (!transcript.trim()) throw new Error('This chat has nothing to distill yet.')

  const existing = input.docSlug ? await wikiService.read(input.docSlug) : null
  const prompt = distillPrompt({
    transcript,
    chatTitle: conversation.title,
    checkpointSummary,
    titleHint: input.title,
    ...(existing && { existingDoc: { title: existing.title, body: existing.body } })
  })

  const live = agentSessionService.getAgent(input.conversationId)
  const done = await summarizeChat({
    job: 'chat-distill',
    prompt,
    ...(live?.brand === 'ollama' && live.model && { localModel: `ollama:${live.model}` })
  })

  const fallbackTitle = input.title?.trim() || existing?.title || conversation.title || 'Chat notes'
  if (!done) {
    getDiagnosticsLog().record({
      src: 'main',
      level: 'warn',
      tag: 'compaction',
      msg: 'distill to wiki fell back to the plain digest',
      data: {
        conversationId: input.conversationId,
        brand: live?.brand ?? null,
        stage: 'distill',
        checkpoint: !!(input.checkpointId || input.dividerMessageId)
      }
    })
    return {
      draft: plainDistill(slice, checkpointSummary),
      suggestedTitle: fallbackTitle,
      suggestedSlug: existing?.name ?? suggestWikiSlug(fallbackTitle),
      fallback: true
    }
  }
  const { title, body } = parseDistillDraft(done.text, fallbackTitle)
  return {
    draft: body,
    suggestedTitle: title,
    suggestedSlug: existing?.name ?? suggestWikiSlug(title),
    model: done.model
  }
}
