import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { DETACHED_TASK_OWNER_PREFIX } from '../../shared/streamEvents'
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
import type { RouteHints } from '../../shared/delegate/route'
import {
  getCompactionCheckpointById,
  getConversation,
  getMessagesByConversation
} from './ChatDatabase'
import { hostCompletion } from './delegate'
import { agentSessionService } from './AgentSessionService'
import { wikiService } from './WikiService'
import { getDiagnosticsLog } from '../diagnostics/mainDiagnostics'

const DISTILL_OWNER = `${DETACHED_TASK_OWNER_PREFIX}chat-distill`
const DISTILL_TIMEOUT_SECONDS = 120
const WRITING_CHEAP: RouteHints = { taskClass: 'writing', maxTier: 'cheap' }
const WRITING_LOCAL: RouteHints = { taskClass: 'writing', maxTier: 'local' }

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

  const scratch = path.join(app.getPath('userData'), 'chat-distill-scratch')
  fs.mkdirSync(scratch, { recursive: true })
  const run = (hints: RouteHints, explicit?: string): ReturnType<typeof hostCompletion> =>
    hostCompletion({
      owner: DISTILL_OWNER,
      prompt,
      cwd: scratch,
      hints,
      ...(explicit && { explicit }),
      timeoutSeconds: DISTILL_TIMEOUT_SECONDS
    })

  const live = agentSessionService.getAgent(input.conversationId)
  const localModel = live?.brand === 'ollama' && live.model ? `ollama:${live.model}` : undefined
  const done = localModel
    ? await run(WRITING_LOCAL, localModel)
    : ((await run(WRITING_CHEAP)) ?? (await run(WRITING_LOCAL)))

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
