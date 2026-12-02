// Permission modes, permission requests and their decisions (WS47-6).

import { computed, reactive, toRaw } from 'vue'
import { resolvePermissionMode } from '@shared/agents/chatBounds'
import { adapterOf } from '@renderer/composables/useAgentConfig'
import { notifyError } from '@renderer/utils/notifyError'
import {
  type AgentConfigReport,
  INTERACTION_BUSY_MESSAGE,
  type PermissionRequest
} from '@shared/streamEvents'
import type { AgentBrand } from '@shared/adapters/types'
import { HTTP_AGENTIC_BRANDS, isHttpAgenticBrand } from '@shared/adapters'
import {
  defaultOptionId,
  optionBehavior,
  type PermissionDecision,
  type PermissionDelivery
} from '@shared/permissions'
import { type ChatNotificationEvent, chatNotifyRequest } from '@renderer/utils/chatNotification'
import { agentBrandLabel } from '@shared/agentBrands'
import { useAppStore } from '@renderer/stores/app'
import type { ChatMessage } from '../../types'
import { DRAFT_KEY } from './shared'
import type { ClaudeCliMode, PermissionMode } from './types'
import type { PermissionsContext } from './context'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the API is the inferred return; see ./context
export function createPermissions(c: PermissionsContext) {
  const {
    _currentConvId,
    agentActivity,
    agentConfigFor,
    convStates,
    ensureConvState,
    focusedPermissions,
    keyFor,
    notifyScroll,
    ownerKeyOf,
    pendingPermissions,
    readState,
    reportPersistFailure,
    selectedAgent,
    settingsStore,
    summaryOf
  } = c

  const CLI_MODE: Record<PermissionMode, ClaudeCliMode> = {
    default: 'default',
    auto: 'acceptEdits',
    plan: 'plan'
  }
  const permissionModes = reactive(new Map<string, PermissionMode>())

  /** Clamp a mode to `chat.allowAutoPermission` for the conversation's brand (WS24-9). */
  function boundPermissionMode(convKey: string, mode: PermissionMode): PermissionMode {
    const agent = agentConfigFor(convKey)
    return resolvePermissionMode(
      mode,
      settingsStore.get('chat.allowAutoPermission') !== false,
      agent ? adapterOf(agent)?.capabilities.permissionModes : undefined
    )
  }

  function getPermissionMode(convKey: string): PermissionMode {
    return boundPermissionMode(convKey, storedPermissionMode(convKey))
  }

  function storedPermissionMode(convKey: string): PermissionMode {
    const override = permissionModes.get(convKey)
    if (override) return override
    // HTTP-agentic brands have their own selector now, but must NOT inherit the
    // global sticky default the user set for another brand (e.g. flipping Claude
    // to Auto). Default them to 'default' (prompt) so writes stay gated until the
    // user opts into Auto on the Ollama composer itself.
    if (isHttpAgenticConv(convKey)) return 'default'
    // Otherwise fall back to the persisted default (chat.permissionMode) so the
    // mode the user last left the composer in survives restarts and seeds any
    // conversation without its own override.
    return settingsStore.get('chat.permissionMode') as PermissionMode
  }

  /** Push a conversation's permission mode to its live CLI session (no-op if none). */
  function syncPermissionMode(convKey: string): void {
    if (convKey === DRAFT_KEY) return
    // Codex/Cursor re-spawn a fresh process per turn (`multiTurn: 'resume-exec'`)
    // instead of keeping one alive — there is no live control channel to push a
    // mode change into, so the mode is store-only there (Codex prepends its plan
    // prompt at send time instead). Skip the IPC to avoid a no-op round-trip.
    // Claude and Antigravity are both `'stream-session'` (a persistent process
    // the mode change can reach immediately) and always sync. This used
    // to key off `nativeInteractionTools`, which meant "brand ships its own
    // AskUserQuestion-equivalent" — true for Claude, but Antigravity flipped
    // that to false (Step 1 of the orchestration plan, to unlock kleron_ask_user
    // over MCP) even though its `setPermissionMode()` is fully live, so that
    // check silently stopped reaching Antigravity too. `multiTurn` is what this
    // gate actually means.
    const convAgent = agentConfigFor(convKey)
    const adapter = convAgent ? adapterOf(convAgent) : undefined
    if (adapter && adapter.capabilities.multiTurn === 'resume-exec' && !isHttpAgenticConv(convKey))
      return
    const mode = CLI_MODE[getPermissionMode(convKey)]
    window.api.claudeStreamSetPermissionMode(convKey, mode).catch((error: unknown) => {
      notifyError({
        title: "Couldn't change the running agent's permission mode",
        description:
          'The session may still use its previous mode. Stop the turn and send again to apply it.',
        error
      })
    })
  }

  /** Read a specific conversation's permission mode (spawned panels address by convId). */
  function permissionModeFor(convId: string | null): PermissionMode {
    return getPermissionMode(keyFor(convId))
  }

  /** Set a specific conversation's permission mode (mirrors the focused setter). */
  function setPermissionModeFor(
    convId: string | null,
    requested: PermissionMode,
    opts: { sticky?: boolean } = {}
  ): void {
    const convKey = keyFor(convId)
    const mode = boundPermissionMode(convKey, requested)
    permissionModes.set(convKey, mode)
    // Persist as the sticky default so the choice survives app restarts. A
    // squad job's unattended mode is its own, not the user's new default.
    if (opts.sticky !== false) void settingsStore.set('chat.permissionMode', mode)
    syncPermissionMode(convKey)
    // Short-circuit: switching to Auto mid-turn should also clear any card
    // already on screen, not just future requests. Questions / plan exits still
    // need a human, so they stay queued.
    if (mode === 'auto') autoAllowPending(convKey)
  }

  /** Focused conversation's permission mode (writable view for the composer). */
  const focusedPermissionMode = computed<PermissionMode>({
    get: () => permissionModeFor(_currentConvId.value),
    set: (mode) => setPermissionModeFor(_currentConvId.value, mode)
  })

  /** Auto-allow a conversation's queued generic tool requests (Auto-mode drain). */
  function autoAllowPending(convKey: string): void {
    const list = pendingPermissions.get(convKey)
    if (!list) return
    for (const req of list) {
      if (req.toolName === 'AskUserQuestion' || req.toolName === 'ExitPlanMode') continue
      if (!autoAllowable(req)) continue
      // Auto-decisions land well inside the ack window, so they always deliver
      // in-band — nothing to resume.
      void respondToPermission(convKey, {
        requestId: req.requestId,
        behavior: 'allow',
        updatedInput: req.toolInput
      })
    }
  }

  // Cycle order for the keyboard-shortcut / command-palette mode toggle.
  const PERMISSION_MODE_CYCLE: PermissionMode[] = ['default', 'auto', 'plan']

  /**
   * Advance the focused conversation's permission mode to the next in the
   * cycle. Brand-aware: only cycles through the modes the selected agent's
   * adapter exposes (Codex skips 'default', offering Auto ⇄ Plan), minus Auto
   * when `chat.allowAutoPermission` is off.
   */
  function cyclePermissionMode(): PermissionMode {
    const adapter = selectedAgent.value ? adapterOf(selectedAgent.value) : undefined
    const allowed = adapter?.capabilities.permissionModes
    const convKey = keyFor(_currentConvId.value)
    const cycle = (
      allowed && allowed.length > 0
        ? PERMISSION_MODE_CYCLE.filter((m) => allowed.includes(m))
        : PERMISSION_MODE_CYCLE
    ).filter((m) => boundPermissionMode(convKey, m) === m)
    const i = cycle.indexOf(focusedPermissionMode.value)
    const next = cycle[(i + 1) % cycle.length]
    focusedPermissionMode.value = next
    return next
  }

  /**
   * First pending generic gated-tool request for the focused conversation.
   * AskUserQuestion / ExitPlanMode are excluded — they need the richer card
   * (answers / plan review), not a blanket allow/deny.
   */
  function firstFocusedGatedRequest(): PermissionRequest | undefined {
    return focusedPermissions.value.find(
      (r) => r.toolName !== 'AskUserQuestion' && r.toolName !== 'ExitPlanMode'
    )
  }

  /** Allow the focused conversation's first pending gated tool. Returns its name, or null. */
  function allowFocusedPermission(): string | null {
    const req = firstFocusedGatedRequest()
    if (!req || req.policyDenied) return null
    allowPermission(keyFor(_currentConvId.value), req.requestId)
    return req.toolName
  }

  /** Deny the focused conversation's first pending gated tool. Returns its name, or null. */
  function denyFocusedPermission(): string | null {
    const req = firstFocusedGatedRequest()
    if (!req) return null
    denyPermission(keyFor(_currentConvId.value), req.requestId)
    return req.toolName
  }

  /** "Always allow": switch the focused thread to Auto, which also drains queued cards. */
  function allowFocusedAlways(): void {
    focusedPermissionMode.value = 'auto'
  }

  /** The brand driving a conversation, from its most recent branded message. */
  function conversationBrand(convKey: string): AgentBrand | undefined {
    const state = convStates.get(convKey)
    if (!state) return undefined
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const b = state.messages[i].brand
      if (b) return b
    }
    return undefined
  }

  /**
   * True when a conversation runs on the in-process HTTP-agentic loop
   * (Ollama/OpenRouter/Kimi). These brands expose no permission-mode selector, so
   * Auto isn't a state the user can see or control for them — callers use this to
   * avoid silently auto-approving and to remember "always allow" per-tool instead.
   */
  function isHttpAgenticConv(convKey: string): boolean {
    const b = conversationBrand(convKey)
    if (b) return HTTP_AGENTIC_BRANDS.has(b)
    // No branded message yet (fresh draft / not yet sent): fall back to this
    // conversation's composer agent, not the focused one — a background thread
    // that hasn't spoken still has its own selection.
    return isHttpAgenticBrand(agentConfigFor(convKey)?.brand)
  }

  /**
   * Whether Auto / always-allow may answer a request without the card. Never a
   * policy-denied one, and never an option list with no allow_once to echo.
   */
  function autoAllowable(req: PermissionRequest): boolean {
    if (req.policyDenied) return false
    return !req.options || !!defaultOptionId(req.options, 'allow')
  }

  /** Record an agent-side model/mode change against its conversation. */
  function ingestAgentConfig(terminalId: string, config: AgentConfigReport): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    const state = ensureConvState(convKey)
    state.agentReportedConfig = { ...state.agentReportedConfig, ...config }
  }

  function agentReportedConfigFor(convId: string | null): AgentConfigReport | null {
    return readState(convId).agentReportedConfig
  }

  /** Route an incoming permission request to its owning conversation's queue. */
  function ingestPermissionRequest(terminalId: string, req: PermissionRequest): void {
    const convKey = ownerKeyOf(terminalId)
    if (!convKey) return
    // Tiered gating. Questions and plan exits always need a human, so they
    // surface as cards regardless of mode. Other gated tools are silently
    // allowed when the thread is in Auto mode OR the specific tool was marked
    // "always allow" (agents.mcp.alwaysAllow) on a prior prompt.
    const interactive = req.toolName === 'AskUserQuestion' || req.toolName === 'ExitPlanMode'
    const needsCard = interactive || !autoAllowable(req)
    const alwaysAllowed =
      !needsCard && (settingsStore.get('agents.mcp.alwaysAllow') as string[]).includes(req.toolName)
    // Auto silently allows generic gated tools. HTTP-agentic brands are safe here
    // because getPermissionMode never hands them an INHERITED Auto — only one the
    // user explicitly chose on the Ollama composer's own selector.
    if (!needsCard && (alwaysAllowed || getPermissionMode(convKey) === 'auto')) {
      // Not queued yet, so respondToPermission can't look up its options.
      const optionId = defaultOptionId(req.options, 'allow')
      void respondToPermission(convKey, {
        requestId: req.requestId,
        behavior: 'allow',
        updatedInput: req.toolInput,
        ...(optionId && { optionId })
      })
      return
    }
    const list = pendingPermissions.get(convKey) ?? []
    if (list.some((r) => r.requestId === req.requestId)) return // de-dupe
    // Claude's native AskUserQuestion / ExitPlanMode path does not go through
    // the MCP broker. Cap interactive cards at one live card so a parallel
    // batch cannot stack questionnaires the way Grok/Cursor did via MCP.
    // Generic gated tools (writes, etc.) may still queue — that's the CLI's
    // existing permission UX.
    if (
      interactive &&
      list.some((r) => r.toolName === 'AskUserQuestion' || r.toolName === 'ExitPlanMode')
    ) {
      void respondToPermission(convKey, {
        requestId: req.requestId,
        behavior: 'deny',
        message: INTERACTION_BUSY_MESSAGE
      })
      return
    }
    pendingPermissions.set(convKey, [...list, { ...req, receivedAt: Date.now() }])
    notifyChatEvent(convKey, { type: 'attention', toolName: req.toolName })
  }

  /**
   * Hand a chat event to main's notifications layer (spec-notifications §3.2),
   * which decides whether it shows. Reads the owning conversation, never the
   * focused one. A draft has no row for a click to open, so it stays quiet.
   */
  function notifyChatEvent(convKey: string, event: ChatNotificationEvent): void {
    if (convKey === DRAFT_KEY) return
    const agent = agentConfigFor(convKey)
    const brandLabel = agent?.brand ? agentBrandLabel(agent.brand) : 'Agent'
    window.api.notify(
      chatNotifyRequest(event, {
        conversationId: convKey,
        chatTitle: summaryOf(convKey)?.title || 'Untitled chat',
        agentName: agent?.label ?? brandLabel,
        brandLabel,
        projectName: useAppStore().currentProject?.name ?? null
      })
    )
  }

  /** A turn finished for real: a streaming bubble is still open to complete. */
  function notifyTurnComplete(terminalId: string): void {
    const found = c.findStreamingMessage(terminalId)
    if (found) notifyChatEvent(found.convKey, { type: 'turnComplete' })
  }

  // Dev fixture (WS28-3): queue a synthetic option-list card on the focused
  // thread, e.g. `__kleronPermissionFixture()` or `__kleronPermissionFixture('policy')`.
  // The chosen optionId shows in main's `[ipc] respondToPermission reached` log.
  if (import.meta.env.DEV) {
    ;(window as unknown as Record<string, unknown>).__kleronPermissionFixture = (
      variant: 'options' | 'always-only' | 'policy' = 'options'
    ): void => {
      const convKey = keyFor(_currentConvId.value)
      const req: PermissionRequest = {
        requestId: `fixture-${Date.now()}`,
        toolName: 'shell',
        toolInput: { command: 'rm -rf build' },
        description: 'Synthetic ACP permission request',
        options:
          variant === 'always-only'
            ? [
                { optionId: 'fx-allow-always', name: 'Always allow', kind: 'allow_always' },
                { optionId: 'fx-reject-always', name: 'Never allow', kind: 'reject_always' }
              ]
            : [
                { optionId: 'fx-allow-once', name: 'Allow once', kind: 'allow_once' },
                { optionId: 'fx-allow-always', name: 'Always allow', kind: 'allow_always' },
                { optionId: 'fx-reject-once', name: 'Reject', kind: 'reject_once' }
              ],
        ...(variant === 'policy' && { policyDenied: { reason: 'Blocked by command policy.' } })
      }
      pendingPermissions.set(convKey, [...(pendingPermissions.get(convKey) ?? []), req])
    }
  }

  /** Persist a tool name to the always-allow list (silent-approve on future prompts). */
  function addAlwaysAllowTool(toolName: string): void {
    const list = (settingsStore.get('agents.mcp.alwaysAllow') as string[]) ?? []
    if (list.includes(toolName)) return
    void settingsStore.set('agents.mcp.alwaysAllow', [...list, toolName])
  }

  /** Clear the always-allow list (every gated tool prompts again). Returns the cleared count. */
  function clearAlwaysAllowTools(): number {
    const count = ((settingsStore.get('agents.mcp.alwaysAllow') as string[]) ?? []).length
    if (count) void settingsStore.set('agents.mcp.alwaysAllow', [])
    return count
  }

  /** Remove a resolved/cancelled request from a conversation's queue. */
  function dropPermission(convKey: string, requestId: string): void {
    const list = pendingPermissions.get(convKey)
    if (!list) return
    const next = list.filter((r) => r.requestId !== requestId)
    if (next.length) pendingPermissions.set(convKey, next)
    else pendingPermissions.delete(convKey)
  }

  /** Discard all pending requests for a conversation (e.g. on interrupt/stop). */
  function clearPermissions(convKey: string): void {
    pendingPermissions.delete(convKey)
  }

  /**
   * Answer a pending permission request and write the decision to the CLI.
   * `convKey` is the conversation id (which is also the stream conversationId).
   *
   * Resolves true when the decision could NOT be delivered in-band — the
   * agent's MCP client abandons a tool call after 60s, so any card the user
   * sat with for longer answers into a dead request. The caller must then
   * replay the decision as a user turn (see ChatPermissionPrompt's `resume`).
   */
  async function respondToPermission(
    convKey: string,
    decision: PermissionDecision
  ): Promise<boolean> {
    return (await deliverPermission(convKey, decision)) === 'resume'
  }

  /**
   * `respondToPermission`, reporting how the decision landed. The card only
   * needs `resume`; the Hub's inbox (H36) answers away from the thread, so it
   * reports `lost` too.
   */
  async function deliverPermission(
    convKey: string,
    decision: PermissionDecision
  ): Promise<PermissionDelivery> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === decision.requestId)
    // Kleron's policy already refused this one; no path may turn it into an allow.
    if (req?.policyDenied && decision.behavior === 'allow') {
      decision = {
        requestId: decision.requestId,
        behavior: 'deny',
        message: req.policyDenied.reason
      }
    }
    // Option-list agents expect an optionId back. Decisions made off the card
    // (Auto, shortcuts, legacy allow/deny) pick the matching once-option.
    if (req?.options && !decision.optionId) {
      const optionId = defaultOptionId(req.options, decision.behavior)
      if (optionId) decision = { ...decision, optionId }
    }
    dropPermission(convKey, decision.requestId)
    if (convKey === DRAFT_KEY) return 'delivered' // no live session backs the draft thread
    // Strip any Vue reactive Proxies from updatedInput before IPC serialization.
    // Reactive Proxies stored in a reactive Map are lazily wrapped — spreading
    // them produces nested Proxies that fail Electron's structured-clone step.
    const safeDecision = decision.updatedInput
      ? { ...decision, updatedInput: JSON.parse(JSON.stringify(toRaw(decision.updatedInput))) }
      : decision
    try {
      const result = await window.api.claudeStreamRespondToPermission(convKey, safeDecision)
      if (result?.needsResume) return 'resume'
      return result?.delivered === false ? 'lost' : 'delivered'
    } catch (err) {
      console.error('[chat] respondToPermission IPC error:', err, { convKey, decision })
      return 'lost'
    }
  }

  /** Allow or deny a gated tool off its card (the Hub's inbox, H36). */
  function decidePermission(
    convKey: string,
    requestId: string,
    allow: boolean
  ): Promise<PermissionDelivery> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    return deliverPermission(
      convKey,
      allow
        ? { requestId, behavior: 'allow', updatedInput: req?.toolInput ?? {} }
        : { requestId, behavior: 'deny' }
    )
  }

  /**
   * True when a live card's tool call has already been released, so a decision
   * on it will have to be replayed as a user turn. Always false for Claude's
   * native control-protocol cards, which have no such timeout.
   */
  async function isInteractionDetached(requestId: string): Promise<boolean> {
    try {
      return await window.api.kleronMcpIsInteractionDetached(requestId)
    } catch {
      return false
    }
  }

  /** Allow a gated tool to run with its original (or overridden) input. */
  function allowPermission(
    convKey: string,
    requestId: string,
    updatedInput?: Record<string, unknown>
  ): Promise<boolean> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    return respondToPermission(convKey, {
      requestId,
      behavior: 'allow',
      updatedInput: updatedInput ?? req?.toolInput ?? {}
    })
  }

  /** Deny a gated tool, optionally with feedback shown to the agent. */
  function denyPermission(convKey: string, requestId: string, message?: string): Promise<boolean> {
    return respondToPermission(convKey, { requestId, behavior: 'deny', message })
  }

  /** Answer an option-list request with one of its agent-supplied options. */
  function choosePermissionOption(
    convKey: string,
    requestId: string,
    optionId: string
  ): Promise<boolean> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    const option = req?.options?.find((o) => o.optionId === optionId)
    if (!req || !option) return Promise.resolve(false)
    const behavior = optionBehavior(option.kind)
    return respondToPermission(convKey, {
      requestId,
      behavior,
      optionId,
      ...(behavior === 'allow' && { updatedInput: req.toolInput })
    })
  }

  /**
   * Answer an AskUserQuestion request. The CLI reads the user's selection from
   * the tool input's `answers` map (question text → chosen label); `annotations`
   * carries optional free-text notes per question. We merge them onto the
   * original input and allow the tool to run.
   */
  function answerQuestions(
    convKey: string,
    requestId: string,
    answers: Record<string, string>,
    annotations?: Record<string, { notes?: string }>
  ): Promise<boolean> {
    const req = pendingPermissions.get(convKey)?.find((r) => r.requestId === requestId)
    if (!req) return Promise.resolve(false)
    return allowPermission(convKey, requestId, {
      ...req.toolInput,
      answers,
      ...(annotations && { annotations })
    })
  }

  /**
   * Record a live permission decision (plan approve/reject, AskUserQuestion
   * answer) into the transcript. These decisions are made MID-TURN — the agent
   * is still streaming when the user clicks — so this splits the turn:
   *
   *  1. Freeze the in-flight agent bubble so the agent's continued response can't
   *     keep appending to it. When `planDecision` is given, the bubble's
   *     ExitPlanMode parts collapse into a single LOCKED plan card (so the
   *     approved/rejected plan stays visible but can never be re-approved).
   *  2. Echo the user's decision as a user message AFTER the frozen bubble.
   *  3. Open a fresh agent bubble so the continuation renders BELOW the echo
   *     instead of above it.
   *
   * Must run BEFORE the permission is resolved (allow/deny), so the frozen
   * bubble still sees ExitPlanMode as pending and treats the plan as handled
   * live. Falls back to a plain echo if there is no active streaming turn.
   */
  function recordPermissionDecision(
    convKey: string,
    echoContent: string,
    planDecision?: 'approved' | 'rejected'
  ): void {
    const state = convStates.get(convKey)
    const termId = state?.streamingTurnTerminalId ?? null
    const streamingMsg =
      termId && state ? state.messages.find((m) => m.terminalId === termId && m.streaming) : null
    const agentLabel = streamingMsg?.agentLabel ?? ''
    const agentIcon = streamingMsg?.agentIcon
    const model = agentActivity.get(convKey)?.model ?? ''

    // 1. Freeze the in-flight bubble (collapses the plan into a locked card).
    if (termId) c.completeAgentMessage(termId, false, undefined, planDecision)

    // 2. Echo the decision as a user message after the frozen bubble.
    const echo: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: echoContent,
      timestamp: new Date().toISOString()
    }
    if (state) {
      state.messages.push(echo)
      notifyScroll()
    } else {
      c.addMessage(echo)
    }
    if (convKey !== DRAFT_KEY) {
      c.persistMessage(convKey, echo).catch(reportPersistFailure('permission decision echo'))
    }

    // 3. Open a fresh agent bubble so the continuation renders below the echo.
    if (termId) c.startAgentMessage(termId, agentLabel, agentIcon, model, streamingMsg?.brand)
  }

  return {
    CLI_MODE,
    permissionModes,
    boundPermissionMode,
    getPermissionMode,
    storedPermissionMode,
    syncPermissionMode,
    permissionModeFor,
    setPermissionModeFor,
    focusedPermissionMode,
    autoAllowPending,
    PERMISSION_MODE_CYCLE,
    cyclePermissionMode,
    firstFocusedGatedRequest,
    allowFocusedPermission,
    denyFocusedPermission,
    allowFocusedAlways,
    conversationBrand,
    isHttpAgenticConv,
    autoAllowable,
    ingestAgentConfig,
    agentReportedConfigFor,
    ingestPermissionRequest,
    notifyChatEvent,
    notifyTurnComplete,
    addAlwaysAllowTool,
    clearAlwaysAllowTools,
    dropPermission,
    clearPermissions,
    respondToPermission,
    deliverPermission,
    decidePermission,
    isInteractionDetached,
    allowPermission,
    denyPermission,
    choosePermissionOption,
    answerQuestions,
    recordPermissionDecision
  }
}
