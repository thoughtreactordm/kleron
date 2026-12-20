// Composer selection: agent, effort and FAFO per conversation (WS47-6).

import type { AgentConfig, EffortLevel } from '../../types'
import type { AgentBrand } from '@shared/adapters/types'
import { computed, ref, watch } from 'vue'
import { KIRO_AGENT_PREFIX } from '@renderer/composables/useKiroModels'
import { notifyError } from '@renderer/utils/notifyError'
import { brandEfforts, resolveEffectiveEffort, withinCeiling } from '@shared/agents/chatBounds'
import type { ChatEffortCeiling } from '@shared/settings'
import { isDraftKey } from './shared'
import type { ComposerContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createComposer(c: ComposerContext) {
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
        composerSelection: { agentId: state.agentId, effort: state.effort }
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
      if (found && isAgentAvailable(found)) return found
    }
    return defaultAgent.value ?? null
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

  // Dependency detection resolves AFTER the store is constructed (it's hydrated
  // fire-and-forget). If a conversation's selection's CLI turns out to be missing
  // — or the user uninstalls it mid-session — bump that conversation to a
  // runnable agent so chat never sits on a non-executable selection. Runs across
  // ALL conversations, not just the focused one.
  watch(availableAgents, () => {
    if (availableAgents.value.length === 0) return
    const fallbackId = defaultAgent.value?.id ?? null
    const focusedKey = keyFor(_currentConvId.value)
    const staleKiro = new Map<string, string>()
    for (const [key, state] of convStates) {
      if (!state.agentId) continue
      ensureModelsForAgent(state.agentId)
      const agent = getAgentById(state.agentId)
      if (agent && isAgentAvailable(agent)) continue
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
  /** Focused conversation's FAFO toggle (per-chat). */
  // Chat bounds (WS24-9). FAFO reads as off when disallowed, so every kickoff
  // path runs in a worktree without checking the setting itself.
  const fafoAllowed = computed(() => settingsStore.get('chat.allowFafo') !== false)
  const fafoMode = computed<boolean>({
    get: () => fafoAllowed.value && readState(_currentConvId.value).fafoMode,
    set: (v) => {
      readState(_currentConvId.value).fafoMode = v
    }
  })

  // ── Conversation-scoped composer accessors ──────────────────────────────
  // The `selectedAgent`/`selectedEffort`/`fafoMode` computeds above
  // always track the FOCUSED conversation. Spawned chat panels (Chat.vue) drive
  // their own conversation independently of focus, so they must address the
  // composer selection by explicit convId — exactly like `getMessagesFor` et al.
  function effortFor(convId: string | null): EffortLevel | null {
    return readState(convId).effort
  }
  function fafoFor(convId: string | null): boolean {
    return fafoAllowed.value && readState(convId).fafoMode
  }
  /**
   * The effort a send path uses for `requested` on `agent`, clamped to
   * `chat.effortCeiling` (WS24-9). `fromPicker` marks a composer selection, which
   * a hidden picker drops in favour of the ceiling; card and task efforts are
   * explicit and only clamped.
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
  /** The effort a conversation's next send uses (its composer selection, bounded). */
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

  // ── Effort cycle (keyboard / palette) ────────────────────────────────────
  // Richest → leanest ring, filtered per the selected agent exactly like the
  // effort picker (AgentSelectorBar): max/ultracode stay Claude-only and 'none'
  // only appears when an agent lists it in `validEfforts`.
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
   * Efforts the composer offers for `agent`: its brand's levels at or below
   * `chat.effortCeiling`, plus Default (null) only while the ceiling is
   * unlimited — under a ceiling, Default would hand the level to the CLI (WS24-9).
   */
  function effortOptionsFor(agent: AgentConfig | null): (EffortLevel | null)[] {
    const levels = brandEfforts(agent)
    if (levels.length === 0) return []
    const ceiling = settingsStore.get('chat.effortCeiling') as ChatEffortCeiling
    const bounded = levels.filter((e) => withinCeiling(e, ceiling))
    return ceiling === 'unlimited' ? [null, ...bounded] : bounded
  }

  /** Whether the focused conversation's agent exposes adjustable reasoning effort. */
  const canCycleEffort = computed(() => effortCycleFor(selectedAgent.value).length > 0)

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
    return { effort: next, label: EFFORT_LABELS[next ?? ''] ?? 'Default' }
  }

  /** Flip the focused conversation's FAFO toggle. Returns the new value. */
  function toggleFafo(): boolean {
    if (!fafoAllowed.value) return false
    const next = !fafoMode.value
    fafoMode.value = next
    return next
  }

  // ── Agent picker (keyboard) ──────────────────────────────────────────────
  // A shortcut can't reach into a specific AgentSelectorBar's popover, so it
  // bumps this nonce carrying the target composer key; the bar whose thread
  // matches opens its own keyboard-navigable picker. Targets the focused chat.
  const agentPickerRequest = ref<{ key: string | null; nonce: number }>({ key: null, nonce: 0 })
  function requestAgentPicker(convId: string | null): void {
    agentPickerRequest.value = { key: convId, nonce: agentPickerRequest.value.nonce + 1 }
  }

  // ── Composer focus ───────────────────────────────────────────────────────
  // Same nonce pattern: the Chat panel bound to `key` focuses its own prompt
  // (a spin-off opens its chat and lands the cursor there, WS65-3).
  const composerFocusRequest = ref<{ key: string | null; nonce: number }>({ key: null, nonce: 0 })
  function requestComposerFocus(convId: string | null): void {
    composerFocusRequest.value = { key: convId, nonce: composerFocusRequest.value.nonce + 1 }
  }

  const MULTI_AGENT_ICON = 'i-tabler-stack-2'

  function setSelectedAgent(agent: AgentConfig | null): void {
    selectedAgent.value = agent
  }

  /**
   * Point the conversation's icon at the agents that actually replied. It is
   * seeded at creation from the composer's agent then, which a switch before
   * the first send leaves wrong (a Kiro chat showing Claude). One agent → its
   * icon; several → the multi-agent icon, which never reverts, since a
   * windowed message list may not hold the older agents' replies.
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
    persistStickySelection,
    persistComposerSelection,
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
    boundedEffort,
    effectiveEffortFor,
    setComposerAgent,
    setComposerEffort,
    setFafoFor,
    EFFORT_CYCLE,
    EFFORT_LABELS,
    effortCycleFor,
    effortOptionsFor,
    canCycleEffort,
    cycleEffort,
    toggleFafo,
    agentPickerRequest,
    requestAgentPicker,
    composerFocusRequest,
    requestComposerFocus,
    MULTI_AGENT_ICON,
    setSelectedAgent,
    syncConversationIcon
  }
}
