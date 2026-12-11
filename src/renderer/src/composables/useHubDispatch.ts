// The window side of a Hub dispatch (WS35-24, spec-hub H33–H35). Main has made
// the target space live; this adopts it if it's new here, creates the chat in
// its db marked as started from the Hub, and sends the prompt through the same
// path a queued message takes (`useChatSend`), so the turn runs as any chat in
// that space would: its agent, its cwd, its permission mode. Main hears back as
// soon as the chat exists; the turn keeps going without it.
import { brandEfforts, clampEffort } from '@shared/agents/chatBounds'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import type { AgentConfig } from '@renderer/types'
import type { HubDispatchReply, HubDispatchRequest, HubJobDispatchRequest } from '@shared/spaces'
import { useAgentConfig } from './useAgentConfig'
import { useChatSend } from './useChatSend'

/**
 * The agent a dispatch names, among the runnable ones, or why none fits. Null
 * when it names none: the chat takes the default a new chat there would.
 */
export function pickDispatchAgent(
  available: readonly AgentConfig[],
  want: { agentId?: string; agent?: string; model?: string },
  forBrand: (brand: string) => AgentConfig | null
): { agent: AgentConfig | null } | { error: string } {
  const exactId = want.agentId?.trim()
  if (exactId) {
    const direct = available.find((a) => a.id === exactId)
    if (direct) return { agent: direct }
  }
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
    const resolvedEffort: ReasoningEffort | null | undefined =
      request.effort !== undefined
        ? picked.agent
          ? clampEffort(request.effort, brandEfforts(picked.agent))
          : request.effort
        : undefined
    const id = await chat.createConversation(request.title ?? request.prompt.split('\n')[0], {
      cwd: request.cwd,
      ...(picked.agent ? { agentId: picked.agent.id } : {}),
      ...(resolvedEffort !== undefined ? { effort: resolvedEffort } : {}),
      spaceId,
      origin: request.origin,
      // A title the dispatcher chose (a squad job's `Pip: …`) isn't auto-renamed.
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

    send(id, request.prompt, `Couldn't start the chat the Hub sent to ${space.name}`)
    return { ...answer(requestId, id, picked.agent), worktree }
  }

  /**
   * A squad Hub job (WS37-26): a Hub chat, made the way a Familiar's thread is,
   * so there's no space to adopt and no worktree. It runs in the mode main asked for.
   */
  async function startInHub(request: HubJobDispatchRequest): Promise<HubDispatchReply> {
    const { requestId } = request
    const picked = pickDispatchAgent(availableAgents.value, request, (brand) =>
      chat.agentForBrand(brand as NonNullable<AgentConfig['brand']>)
    )
    if ('error' in picked) return { requestId, ok: false, error: picked.error }
    const resolvedEffort: ReasoningEffort | null | undefined =
      request.effort !== undefined
        ? picked.agent
          ? clampEffort(request.effort, brandEfforts(picked.agent))
          : request.effort
        : undefined
    const id = await chat.createConversation(request.title ?? request.prompt.split('\n')[0], {
      hub: true,
      origin: request.origin,
      ...(picked.agent ? { agentId: picked.agent.id } : {}),
      ...(resolvedEffort !== undefined ? { effort: resolvedEffort } : {}),
      ...(request.title ? { fixedTitle: true } : {})
    })
    if (request.permissionMode) {
      chat.setPermissionModeFor(id, request.permissionMode, { sticky: false })
    }
    send(id, request.prompt, "Couldn't start the squad's chat in the Hub")
    return { ...answer(requestId, id, picked.agent), worktree: false }
  }

  /** Send the prompt the way a queued message goes. Main hears back before the turn runs. */
  function send(id: string, prompt: string, failure: string): void {
    const queued: QueuedChatMessage = {
      id: crypto.randomUUID(),
      agentPrompt: prompt,
      text: prompt,
      displayContent: prompt,
      queuedAt: new Date().toISOString()
    }
    sendMessage(id, queued).catch((err) => notifyError({ title: failure, error: err }))
  }

  /** The reply for a chat that exists now: the agent it runs on. */
  function answer(
    requestId: string,
    id: string,
    picked: AgentConfig | null
  ): Extract<HubDispatchReply, { ok: true }> {
    const config = chat.agentConfigFor(id) ?? picked
    const agent = config?.label ?? 'the default agent'
    const brand = config ? (config.brand ?? 'claude') : undefined
    return { requestId, ok: true, chatId: id, agent, ...(brand ? { brand } : {}), worktree: false }
  }

  function reply(requestId: string, started: Promise<HubDispatchReply>): void {
    started
      .catch((err): HubDispatchReply => ({
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }))
      .then((r) => window.api.hubDispatchReply(r))
  }

  window.api.onHubDispatch((request) => reply(request.requestId, start(request)))
  window.api.onHubJobDispatch((request) => reply(request.requestId, startInHub(request)))
}
