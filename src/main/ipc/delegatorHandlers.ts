import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import {
  cheapestDelegateModel,
  geminiDelegateModels,
  hostCompletion,
  ladderStatus,
  suggestRouterLadder
} from '../services/delegate'
import { DELEGATE_BRAND_OF_AGENT, TIERS, type TierLadder } from '../../shared/delegate/route'
import { DETACHED_TASK_OWNER_PREFIX } from '../../shared/streamEvents'
import { settingsService } from '../services/SettingsService'
import { distillChatToWiki } from '../services/chatDistill'
import { chatDbRouter } from '../services/chatDbRouting'
import type { ChatDistillInput } from '../../shared/chatDistill'
import { handleIpc } from './typedIpc'

const TITLE_OWNER = `${DETACHED_TASK_OWNER_PREFIX}chat-title`
const TITLE_TIMEOUT_SECONDS = 30

/**
 * Name a chat with one tool-less call to the cheapest model of the chat's own
 * brand, in an empty scratch folder. Null when the setting is off, the brand
 * has no delegate, it lists no cheap model, or the call fails: the renderer
 * then names the chat from the agent's first reply.
 */
async function titleFromModel(brand: string, text: string): Promise<string | null> {
  if (settingsService.get('chat.autoTitleRemote') === false || !text.trim()) return null
  const delegateBrand = DELEGATE_BRAND_OF_AGENT[brand as keyof typeof DELEGATE_BRAND_OF_AGENT]
  const model = delegateBrand ? cheapestDelegateModel(delegateBrand) : null
  if (!model) return null
  const cwd = path.join(app.getPath('userData'), 'chat-title-scratch')
  fs.mkdirSync(cwd, { recursive: true })
  const done = await hostCompletion({
    owner: TITLE_OWNER,
    prompt: `Generate a short, descriptive title (max 50 characters) for a conversation that starts with this message. Return ONLY the title text, no quotes or punctuation wrapping.\n\nUser: ${text.slice(0, 800)}`,
    cwd,
    hints: { taskClass: 'writing', maxTier: 'cheap' },
    explicit: model,
    timeoutSeconds: TITLE_TIMEOUT_SECONDS
  })
  const title = done?.text.trim().split('\n')[0]?.trim()
  return title || null
}

/**
 * Router settings (WS23-11): ladder row status, "Suggest from catalog", and
 * the Gemini key session's models for the ladder picker (WS40-3).
 */
export function registerDelegatorHandlers(): void {
  handleIpc('delegator:ladderStatus', (_event, raw: unknown) => {
    const input = (raw ?? {}) as Partial<Record<string, unknown>>
    const ladder = Object.fromEntries(
      TIERS.map((t) => {
        const ids = input[t]
        return [t, Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []]
      })
    ) as TierLadder
    return ladderStatus(ladder)
  })
  handleIpc('delegator:suggestLadder', () => suggestRouterLadder())
  handleIpc('delegator:geminiModels', () => geminiDelegateModels())
  handleIpc('chat:titleFromModel', (_event, input: { brand: string; text: string }) =>
    titleFromModel(String(input?.brand ?? ''), String(input?.text ?? ''))
  )
  // Distill to Wiki (spec-chat-compaction CC8): a draft only; the renderer saves it.
  handleIpc('chat:distillToWiki', (_event, input: ChatDistillInput) => {
    const projectKey = chatDbRouter.projectFor(input.conversationId) ?? chatDbRouter.visibleKey()
    return distillChatToWiki(projectKey, input)
  })
}
