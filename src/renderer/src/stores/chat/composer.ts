// Composer selection: agent, effort and FAFO per conversation.

import type { AgentConfig, EffortLevel } from '../../types'
import type { AgentBrand } from '@shared/adapters/types'
import { computed, ref, watch } from 'vue'
import { KIRO_AGENT_PREFIX } from '@renderer/composables/useKiroModels'
import { notifyError } from '@renderer/utils/notifyError'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import {
  brandEfforts,
  isThinkToggle,
  resolveEffectiveEffort,
  withinCeiling
} from '@shared/agents/chatBounds'
import type { ChatEffortCeiling } from '@shared/settings'
import { isDraftKey } from './shared'
import type { ComposerContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createComposer(c: ComposerContext) {
  const { thinkEffortsFor } = useOllamaModels()
  const {
    _currentConvId,
    agentCommands,
    availableAgents,
    convStates,
    defaultAgent,
    ensureModelsForAgent,
    ensureViewState,
    getAgentById,
    isAgentAvailable,
    keyFor,
    kiroFallbackFor,
    readState,
    reportPersistFailure,
    runConvWrite,
    settingsStore,
    stickyComposerSelection,
    summaryOf
  } = c

  function persistStickySelection(agentId: string | null, effort: EffortLevel | null): void {
    const next = { agentId: agentId ?? '', effort: effort ?? '' }
    const current = settingsStore.get('chat.lastComposerSelection')
    if (current?.agentId === next.agentId && current?.effort === next.effort) return
    void settingsStore.set('chat.lastComposerSelection', next)
  }

  function persistComposerSelection(convKey: string): void {
    if (isDraftKey(convKey)) return
    const state = convStates.get(convKey)
    if (!state) return
    runConvWrite(convKey, 'composer selection', () =>
      window.api.chatUpdateConversation(convKey, {
        composerSelection: {
          agentId: state.agentId,
          effort: state.effort,
          ...(state.autoContinue !== null && { autoContinue: state.autoContinue })
        }
      })
    ).catch(reportPersistFailure('composer selection'))
  }

  /**
   * Resolve a stored agent id through the live catalog. A stale or uninstalled
   * id cannot be pinned into a conversation — we fall back to the first
   * runnable agent instead of returning a dead config.
   */
  function resolveAgent(agentId: string | null): AgentConfig | null {
    if (agentId) {
      const found = getAgentById(agentId)
      if (found && isAgentAvailable(found)) return withThinking(found)
    }
    return defaultAgent.value ? withThinking(defaultAgent.value) : null
  }

  // Kept per agent, so a watcher on the composer's agent sees the same object each time.
  const thinkingAgents = new WeakMap<AgentConfig, AgentConfig>()

  /** An Ollama agent with its model's thinking choices as effort, once those are known. */
  function withThinking(agent: AgentConfig): AgentConfig {
    if (agent.brand !== 'ollama' || !agent.model) return agent
    const validEfforts = thinkEffortsFor(agent.model)
    if (validEfforts.length === 0) return agent
    let known = thinkingAgents.get(agent)
    if (!known || known.validEfforts !== validEfforts) {
      known = { ...agent, supportsEffort: true, validEfforts }
      thinkingAgents.set(agent, known)
    }
    return known
  }

  /**
   * An available agent of `brand`: `preferId` if it is one, else the sticky
   * composer pick if it shares the brand, else the brand's first agent.
   */
  function agentForBrand(brand: AgentBrand, preferId?: string | null): AgentConfig | null {
    const ofBrand = (a: AgentConfig | undefined | null): a is AgentConfig =>
      !!a && a.brand === brand && isAgentAvailable(a)
    const preferred = preferId ? getAgentById(preferId) : null
    if (ofBrand(preferred)) return preferred
    const sticky = getAgentById(stickyComposerSelection().agentId ?? '')
    if (ofBrand(sticky)) return sticky
    return availableAgents.value.find(ofBrand) ?? null
  }

  /** Conversation-scoped agent, even when that conversation is not focused. */
  function agentConfigFor(convId: string | null): AgentConfig | null {
    return resolveAgent(readState(convId).agentId)
  }

  function writeComposerAgent(
    convId: string | null,
    agent: AgentConfig | null,
    opts?: { sticky?: boolean }
  ): void {
    const state = readState(convId)
    const prevBrand = resolveAgent(state.agentId)?.brand
    const nextBrand = agent?.brand
    state.agentId = agent?.id ?? null
    if (prevBrand && prevBrand !== nextBrand) {
      agentCommands.delete(keyFor(convId))
    }
    if (opts?.sticky !== false) persistStickySelection(state.agentId, state.effort)
    persistComposerSelection(keyFor(convId))
  }

  function writeComposerEffort(
    convId: string | null,
    effort: EffortLevel | null,
    opts?: { sticky?: boolean }
  ): void {
    const state = readState(convId)
    state.effort = effort
    if (opts?.sticky !== false) persistStickySelection(state.agentId, state.effort)
    persistComposerSelection(keyFor(convId))
  }

  const selectedAgent = computed<AgentConfig | null>({
    get: () => resolveAgent(readState(_currentConvId.value).agentId),
    set: (agent) => writeComposerAgent(_currentConvId.value, agent)
  })
  const selectedEffort = computed<EffortLevel | null>({
    get: () => readState(_currentConvId.value).effort,
    set: (effort) => writeComposerEffort(_currentConvId.value, effort)
  })

  // Dependency detection resolves after this store is constructed. If a conversation's CLI is
  // missing, or is uninstalled mid-session, that conversation moves to a runnable agent. Runs
  // across all conversations, not just the focused one.
  watch(availableAgents, () => {
    if (availableAgents.value.length === 0) return
    const fallbackId = defaultAgent.value?.id ?? null
    const focusedKey = keyFor(_currentConvId.value)
    const staleKiro = new Map<string, string>()
    for (const [key, state] of convStates) {
      if (!state.agentId) continue
      ensureModelsForAgent(state.agentId)
      const agent = getAgentById(state.agentId)
      // An unsent draft has nothing tied to its local model, so it moves on when
      // those are turned off; a chat already on one stays and says why it can't send.
      const draftOnLocalOff =
        isDraftKey(key) &&
        agent?.brand === 'ollama' &&
        settingsStore.get('ollama.enabled') === false
      if (agent && isAgentAvailable(agent) && !draftOnLocalOff) continue
      // A Kiro model the account no longer advertises keeps the brand and
      // moves to Kiro's default model, instead of the global default agent.
      const kiroCandidate = kiroFallbackFor(state.agentId)
      const kiroDefault =
        kiroCandidate && isAgentAvailable(kiroCandidate) ? kiroCandidate : undefined
      const nextId = kiroDefault?.id ?? fallbackId
      if (nextId === state.agentId) continue
      if (kiroDefault)
        staleKiro.set(state.agentId.slice(KIRO_AGENT_PREFIX.length), kiroDefault.label)
      state.agentId = nextId
      persistComposerSelection(key)
      if (key === focusedKey) persistStickySelection(state.agentId, state.effort)
    }
    for (const [model, fallback] of staleKiro) {
      notifyError({
        title: `Kiro model "${model}" is no longer available`,
        description: `Kiro doesn't offer it to this account anymore, so those chats now use ${fallback}. Pick another Kiro model in the agent selector to change it.`,
        icon: 'i-tabler-alert-triangle'
      })
    }
  })
  // FAFO reads as off when disallowed, so every kickoff path runs in a worktree without checking
  // the setting itself.
  const fafoAllowed = computed(() => settingsStore.get('chat.allowFafo') !== false)
  const fafoMode = computed<boolean>({
    get: () => fafoAllowed.value && readState(_currentConvId.value).fafoMode,
    set: (v) => {
      readState(_currentConvId.value).fafoMode = v
    }
  })

  // The `selectedAgent`, `selectedEffort` and `fafoMode` computeds always track the focused
  // conversation. Spawned Chat panels drive their own conversation, so they must address the
  // composer by explicit convId, like `getMessagesFor`.
  function effortFor(convId: string | null): EffortLevel | null {
    return readState(convId).effort
  }
  function fafoFor(convId: string | null): boolean {
    return fafoAllowed.value && readState(convId).fafoMode
  }
  /**
   * The effort a send path uses for `requested` on `agent`, clamped to `chat.effortCeiling`.
   * `fromPicker` marks a composer selection, which a hidden picker drops in favour of the ceiling;
   * card and task efforts are explicit and only clamped.
   */
  function boundedEffort(
    agent: AgentConfig | null | undefined,
    requested: EffortLevel | null | undefined,
    fromPicker = false
  ): EffortLevel | null {
    return resolveEffectiveEffort(agent, requested, {
      ceiling: settingsStore.get('chat.effortCeiling') as ChatEffortCeiling,
      pickerShown: !fromPicker || settingsStore.get('chat.showEffortPicker') !== false
    })
  }
  function effectiveEffortFor(convId: string | null): EffortLevel | null {
    return boundedEffort(agentConfigFor(convId), effortFor(convId), true)
  }
  function setComposerAgent(
    convId: string | null,
    agent: AgentConfig | null,
    opts?: { sticky?: boolean }
  ): void {
    writeComposerAgent(convId, agent, opts)
  }
  function setComposerEffort(
    convId: string | null,
    effort: EffortLevel | null,
    opts?: { sticky?: boolean }
  ): void {
    writeComposerEffort(convId, effort, opts)
  }
  function setFafoFor(convId: string | null, v: boolean): void {
    ensureViewState(convId).fafoMode = v
  }

  function autoContinueFor(convId: string | null): boolean {
    return readState(convId).autoContinue ?? settingsStore.get('chat.autoContinue.enabled')
  }
  function setAutoContinueFor(convId: string | null, on: boolean): void {
    ensureViewState(convId).autoContinue = on
    persistComposerSelection(keyFor(convId))
  }

  // Richest-to-leanest effort ring, filtered per the selected agent exactly like the effort picker
  // in AgentSelectorBar: max and ultracode stay Claude-only, and 'none' only appears when an agent
  // lists it in `validEfforts`.
  const EFFORT_CYCLE: (EffortLevel | null)[] = [
    null,
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
    'ultracode',
    'none'
  ]
  const EFFORT_LABELS: Record<string, string> = {
    '': 'Default',
    none: 'None',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'XHigh',
    max: 'Max',
    ultracode: 'Ultracode'
  }

  function effortCycleFor(agent: AgentConfig | null): (EffortLevel | null)[] {
    if (settingsStore.get('chat.showEffortPicker') === false) return []
    const options = effortOptionsFor(agent)
    return EFFORT_CYCLE.filter((e) => options.includes(e))
  }

  /**
   * Efforts the composer offers for `agent`: its brand's levels at or below `chat.effortCeiling`,
   * plus Default (null) only while the ceiling is unlimited. Under a ceiling, Default would hand
   * the level to the CLI.
   */
  function effortOptionsFor(agent: AgentConfig | null): (EffortLevel | null)[] {
    const levels = brandEfforts(agent)
    if (levels.length === 0) return []
    if (agent?.brand === 'ollama') return [null, ...levels]
    const ceiling = settingsStore.get('chat.effortCeiling') as ChatEffortCeiling
    const bounded = levels.filter((e) => withinCeiling(e, ceiling))
    return ceiling === 'unlimited' ? [null, ...bounded] : bounded
  }

  /**
   * Step the focused conversation's effort (+1 richer, -1 leaner), brand-filtered.
   * Returns the new effort + display label, or null when the selected agent has
   * no adjustable effort (the caller surfaces that).
   */
  function cycleEffort(step: 1 | -1): { effort: EffortLevel | null; label: string } | null {
    const cycle = effortCycleFor(selectedAgent.value)
    if (cycle.length === 0) return null
    const i = cycle.indexOf(selectedEffort.value)
    const base = i === -1 ? 0 : i
    const next = cycle[(base + step + cycle.length) % cycle.length]
    selectedEffort.value = next
    const toggle = isThinkToggle(selectedAgent.value) && next !== null
    const label = toggle ? (next === 'none' ? 'Off' : 'On') : EFFORT_LABELS[next ?? '']
    return { effort: next, label: label ?? 'Default' }
  }

  function toggleFafo(): boolean {
    if (!fafoAllowed.value) return false
    const next = !fafoMode.value
    fafoMode.value = next
    return next
  }

  // A shortcut can't reach into a specific AgentSelectorBar popover, so it bumps this nonce with
  // the target composer key; the bar whose thread matches opens its own keyboard-navigable picker.
  // Targets the focused chat.
  const agentPickerRequest = ref<{ key: string | null; nonce: number }>({ key: null, nonce: 0 })
  function requestAgentPicker(convId: string | null): void {
    agentPickerRequest.value = { key: convId, nonce: agentPickerRequest.value.nonce + 1 }
  }

  // Same nonce pattern: the Chat panel bound to `key` focuses its own prompt (a spin-off opens its
  // chat and lands the cursor there).
  const composerFocusRequest = ref<{ key: string | null; nonce: number }>({ key: null, nonce: 0 })
  function requestComposerFocus(convId: string | null): void {
    composerFocusRequest.value = { key: convId, nonce: composerFocusRequest.value.nonce + 1 }
  }

  const MULTI_AGENT_ICON = 'i-tabler-stack-2'

  /**
   * The icon follows the agents that actually replied. It is seeded from the composer agent at
   * creation, which a switch before the first send leaves wrong. One agent gives its icon; several
   * give the multi-agent icon, which never reverts because a windowed message list may not hold
   * older replies.
   */
  async function syncConversationIcon(conversationId: string): Promise<void> {
    const state = convStates.get(conversationId)
    if (!state) return
    const agentIcons = new Set<string>()
    for (const msg of state.messages) {
      if (msg.role === 'agent' && msg.agentIcon) {
        agentIcons.add(msg.agentIcon)
      }
    }
    const conv = summaryOf(conversationId)
    if (!conv || !agentIcons.size || conv.agentIcon === MULTI_AGENT_ICON) return
    const icon = agentIcons.size > 1 ? MULTI_AGENT_ICON : [...agentIcons][0]
    if (conv.agentIcon === icon) return
    const prevIcon = conv.agentIcon
    conv.agentIcon = icon
    const res = await runConvWrite(conversationId, 'agent icon', () =>
      window.api.chatUpdateConversation(conversationId, { agentIcon: icon })
    )
    if (res === null) conv.agentIcon = prevIcon
  }

  return {
    resolveAgent,
    agentForBrand,
    agentConfigFor,
    writeComposerAgent,
    writeComposerEffort,
    selectedAgent,
    selectedEffort,
    fafoAllowed,
    fafoMode,
    effortFor,
    fafoFor,
    autoContinueFor,
    setAutoContinueFor,
    boundedEffort,
    effectiveEffortFor,
    setComposerAgent,
    setComposerEffort,
    setFafoFor,
    effortOptionsFor,
    cycleEffort,
    toggleFafo,
    agentPickerRequest,
    requestAgentPicker,
    composerFocusRequest,
    requestComposerFocus,
    syncConversationIcon
  }
}
