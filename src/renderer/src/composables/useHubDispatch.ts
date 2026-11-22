// The window side of a Hub dispatch (WS35-24, spec-hub H33–H35). Main has made
// the target space live; this adopts it if it's new here, creates the chat in
// its db marked as started from the Hub, and sends the prompt through the same
// path a queued message takes (`useChatSend`), so the turn runs as any chat in
// that space would: its agent, its cwd, its permission mode. Main hears back as
// soon as the chat exists; the turn keeps going without it.
import { useAppStore } from '@renderer/stores/app'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import type { AgentConfig } from '@renderer/types'
import type { HubDispatchReply, HubDispatchRequest } from '@shared/spaces'
import { useAgentConfig } from './useAgentConfig'
import { useChatSend } from './useChatSend'

/**
 * The agent a dispatch names, among the runnable ones, or why none fits. Null
 * when it names none: the chat takes the default a new chat there would.
 */
export function pickDispatchAgent(
  available: readonly AgentConfig[],
  want: { agent?: string; model?: string },
  forBrand: (brand: string) => AgentConfig | null
): { agent: AgentConfig | null } | { error: string } {
  const brandOf = (a: AgentConfig): string => a.brand ?? 'claude'
  const brand = want.agent?.trim().toLowerCase()
  const model = want.model?.trim()
  const pool = brand ? available.filter((a) => brandOf(a) === brand) : available
  if (brand && pool.length === 0) {
    const brands = [...new Set(available.map(brandOf))].sort()
    return {
      error: `No runnable agent of brand "${want.agent}". The brands here are: ${brands.join(', ')}.`
    }
  }
  if (!model) {
    if (!brand) return { agent: null }
    const agent = forBrand(brand)
    return agent ? { agent } : { error: `No runnable agent of brand "${want.agent}".` }
  }
  const lower = model.toLowerCase()
  const match =
    pool.find((a) => a.id === model || a.model === model) ??
    pool.find(
      (a) =>
        a.id.toLowerCase() === lower ||
        a.model?.toLowerCase() === lower ||
        a.label.toLowerCase() === lower
    )
  if (match) return { agent: match }
  const ids = pool.map((a) => a.model ?? a.id)
  return {
    error:
      `No ${brand ? `${want.agent} ` : ''}model "${model}" is available. ` +
      `Pass one of: ${ids.slice(0, 40).join(', ')}${ids.length > 40 ? ', …' : ''}.`
  }
}

/** Answer main's dispatch requests. Install once, from App.vue. */
export function useHubDispatch(): void {
  const app = useAppStore()
  const chat = useChatStore()
  const { sendMessage } = useChatSend()
  const { availableAgents } = useAgentConfig()

  async function start(request: HubDispatchRequest): Promise<HubDispatchReply> {
    const { requestId, spaceId, space } = request
    const picked = pickDispatchAgent(availableAgents.value, request, (brand) =>
      chat.agentForBrand(brand as NonNullable<AgentConfig['brand']>)
    )
    if ('error' in picked) return { requestId, ok: false, error: picked.error }

    app.adoptHidden(
      spaceId,
      { kind: space.kind, path: space.path },
      { path: space.pmRoot, name: space.name }
    )
    const id = await chat.createConversation(request.title ?? request.prompt.split('\n')[0], {
      cwd: request.cwd,
      ...(picked.agent ? { agentId: picked.agent.id } : {}),
      spaceId,
      origin: request.origin,
      // A title the dispatcher chose (a squad job's `Vivi: …`) isn't auto-renamed.
      ...(request.title ? { fixedTitle: true } : {})
    })
    // A mode that forces isolation runs it in a worktree whatever was asked.
    const worktree = !!request.worktree || !chat.fafoAllowed
    chat.setFafoFor(id, !worktree)
    // A worktree main already cut (a squad job's named branch): the turn runs
    // there instead of cutting its own. Git lists it, so the space's worktree
    // list picks it up the next time that space hydrates.
    if (typeof request.worktree === 'object') {
      const agentId = chat.agentConfigFor(id)?.id ?? picked.agent?.id ?? ''
      chat.bindChatWorktree(request.worktree.id, request.worktree.path, agentId, id)
    }
    if (request.permissionMode) {
      chat.setPermissionModeFor(id, request.permissionMode, { sticky: false })
    }

    const queued: QueuedChatMessage = {
      id: crypto.randomUUID(),
      agentPrompt: request.prompt,
      text: request.prompt,
      displayContent: request.prompt,
      queuedAt: new Date().toISOString()
    }
    sendMessage(id, queued).catch((err) =>
      notifyError({ title: `Couldn't start the chat the Hub sent to ${space.name}`, error: err })
    )
    const config = chat.agentConfigFor(id) ?? picked.agent
    const agent = config?.label ?? 'the default agent'
    const brand = config ? (config.brand ?? 'claude') : undefined
    return { requestId, ok: true, chatId: id, agent, ...(brand ? { brand } : {}), worktree }
  }

  window.api.onHubDispatch((request) => {
    start(request)
      .catch(
        (err): HubDispatchReply => ({
          requestId: request.requestId,
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      )
      .then((reply) => window.api.hubDispatchReply(reply))
  })
}
