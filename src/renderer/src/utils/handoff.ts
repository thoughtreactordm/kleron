import type { AgentBrand } from '@shared/adapters/types'
import { agentBrandLabel } from '@shared/agentBrands'
import type { HandoffDeliveryMode, HandoffDividerPart } from '@shared/chat'
import type { BuildHandoffResult, HandoffModeSetting } from '@shared/chatHandoff'
import type { AgentConfig, ChatMessage } from '@renderer/types'
import { notifyError } from '@renderer/utils/notifyError'
import { openSettingsAt } from '@renderer/composables/openSettingsAt'

/** Format an estimated token count compactly (`6.4k`, `1.2M`, `450`). */
export function formatApproxTokens(tokens: number): string {
  if (!Number.isFinite(tokens) || tokens <= 0) return '0'
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, '')}k`
  }
  return String(Math.round(tokens))
}

function formatTurns(turns: number): string {
  const n = Math.max(0, Math.floor(turns))
  return `${n} ${n === 1 ? 'turn' : 'turns'}`
}

/** Human-readable pill label for a `HandoffDividerPart` (spec-mid-chat-agent-handoff §6.2). */
export function handoffDividerLabel(part: HandoffDividerPart): string {
  const from = part.fromAgentLabel.trim()
  const to = part.toAgentLabel.trim() || 'Agent'
  const turns = formatTurns(part.turnsIncluded)
  const tokensSuffix =
    part.estimatedTokens > 0 ? ` (~${formatApproxTokens(part.estimatedTokens)} tokens)` : ''

  switch (part.mode) {
    case 'native-model-switch':
      return from
        ? `Switched ${from} → ${to} · native session kept`
        : `Switched to ${to} · native session kept`

    case 'delta': {
      const fromClause = from ? ` from ${from}` : ''
      return `Resumed ${to} · caught up on ${turns}${fromClause}${tokensSuffix}`
    }

    case 'summary':
      return from
        ? `Handed off from ${from} → ${to} · summarized ${turns}${tokensSuffix}`
        : `Handed off to ${to} · summarized ${turns}${tokensSuffix}`

    case 'verbatim':
    default:
      return from
        ? `Handed off from ${from} → ${to} · ${turns}${tokensSuffix}`
        : `Handed off to ${to} · ${turns}${tokensSuffix}`
  }
}

export function handoffModeLabel(mode: HandoffDeliveryMode): string {
  switch (mode) {
    case 'verbatim':
      return 'Verbatim'
    case 'delta':
      return 'Delta'
    case 'summary':
      return 'Summary'
    case 'native-model-switch':
      return 'Native session'
  }
}

export type PendingHandoffKind = 'auto' | 'verbatim' | 'summary' | 'delta' | 'native-model-switch'

export interface PendingHandoffInfo {
  fromLabel: string
  fromBrand?: AgentBrand
  toLabel: string
  toBrand?: AgentBrand
  kind: PendingHandoffKind
  sinceMessageId?: string
  chipLabel: string
  tooltip: string
}

export interface DetectPendingHandoffInput {
  messages: readonly ChatMessage[]
  selectedAgent: Pick<AgentConfig, 'label' | 'brand' | 'model'> | null | undefined
  sessionIds?: Record<string, string>
  handoffEnabled: boolean
  handoffMode: HandoffModeSetting
  supportsResumeAcrossModels?: boolean
}

/**
 * Determine whether sending the next turn will hand off from a different agent
 * that previously spoke in this thread (spec-mid-chat-agent-handoff §6.1).
 */
export function detectPendingHandoff(input: DetectPendingHandoffInput): PendingHandoffInfo | null {
  if (!input.handoffEnabled || !input.selectedAgent) return null

  let lastAgentMsg: ChatMessage | undefined
  for (let i = input.messages.length - 1; i >= 0; i--) {
    const m = input.messages[i]
    if (m.role === 'agent') {
      lastAgentMsg = m
      break
    }
  }
  if (!lastAgentMsg) return null

  const lastBrand = lastAgentMsg.brand
  const targetBrand = input.selectedAgent.brand
  const fromLabel =
    lastAgentMsg.agentLabel?.trim() || (lastBrand ? agentBrandLabel(lastBrand) : 'previous agent')
  const toLabel = input.selectedAgent.label

  if (!isAgentSwitchFrom(lastAgentMsg, input.selectedAgent)) return null

  const sameBrand = Boolean(lastBrand && targetBrand && lastBrand === targetBrand)
  const sessionIds = input.sessionIds ?? {}
  const targetHasSession = Boolean(targetBrand && sessionIds[targetBrand])
  const sinceMessageId = targetBrand ? sessionIds[`${targetBrand}SyncedMsgId`] : undefined

  let kind: PendingHandoffKind
  if (sameBrand && targetHasSession && input.supportsResumeAcrossModels) {
    kind = 'native-model-switch'
  } else if (!sameBrand && targetHasSession && sinceMessageId) {
    kind = 'delta'
  } else {
    kind = input.handoffMode
  }

  let tooltip: string
  switch (kind) {
    case 'native-model-switch':
      tooltip = `Switching ${fromLabel} → ${toLabel} on the same provider — native session will be kept. Click to preview.`
      break
    case 'delta':
      tooltip = `Returning to ${toLabel} — intervening turns from ${fromLabel} will be sent as a catch-up delta. Click to preview.`
      break
    case 'summary':
      tooltip = `Switching to ${toLabel} — prior turns will be summarized with recent turns kept verbatim. Click to preview.`
      break
    case 'verbatim':
      tooltip = `Switching to ${toLabel} — prior turns will be carried over verbatim. Click to preview.`
      break
    case 'auto':
    default:
      tooltip = `Switching to ${toLabel} — prior turns will be carried over verbatim under budget, or summarized above it. Click to preview.`
      break
  }

  return {
    fromLabel,
    fromBrand: lastBrand,
    toLabel,
    toBrand: targetBrand,
    kind,
    sinceMessageId: kind === 'delta' ? sinceMessageId : undefined,
    chipLabel: `Handoff from ${fromLabel} ready`,
    tooltip
  }
}

/** Return the newest completed agent message in `messages`, or undefined when none exists. */
export function lastPriorAgentMessage(messages: readonly ChatMessage[]): ChatMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'agent' && !m.streaming) return m
  }
  return undefined
}

/**
 * The picker can hold a bare alias (`haiku`) while a reply carries the id the CLI resolved it to
 * (`claude-haiku-5-5`, sometimes with a release date).
 */
function isSameModel(a: string, b: string): boolean {
  const [x, y] = [a, b].map((id) => id.replace(/-\d{8}$/, ''))
  const resolves = (alias: string, id: string): boolean =>
    /^(opus|sonnet|haiku|fable)$/.test(alias) && id.startsWith(`claude-${alias}-`)
  return x === y || resolves(x, y) || resolves(y, x)
}

/** Whether `target` differs in brand, model, or label from the previous agent message. */
export function isAgentSwitchFrom(
  prevAgent: ChatMessage | undefined,
  target: Pick<AgentConfig, 'label' | 'brand' | 'model'>
): boolean {
  if (!prevAgent) return false
  const lastBrand = prevAgent.brand
  const targetBrand = target.brand
  const lastModel = prevAgent.model?.trim() || undefined
  const targetModel = target.model?.trim() || undefined
  if (lastBrand && targetBrand && lastBrand !== targetBrand) return true
  if (lastModel && targetModel && !isSameModel(lastModel, targetModel)) return true
  if ((!lastModel || !targetModel) && prevAgent.agentLabel?.trim()) {
    return prevAgent.agentLabel.trim() !== target.label
  }
  return false
}

/** Resolve display label and brand for the prior agent when building a divider. */
export function fromAttributionOf(
  prevAgent: ChatMessage | undefined,
  fallbackBrand?: AgentBrand
): { fromAgentLabel: string; fromBrand?: AgentBrand } {
  const brand = prevAgent?.brand ?? fallbackBrand
  return {
    fromAgentLabel:
      prevAgent?.agentLabel?.trim() || (brand ? agentBrandLabel(brand) : 'previous agent'),
    fromBrand: brand
  }
}

/** True when `messages` has at least one non-empty user/agent message strictly after `watermarkId`. */
export function hasMessagesAfterWatermark(
  messages: readonly ChatMessage[],
  watermarkId: string | undefined
): boolean {
  if (!watermarkId) return false
  const idx = messages.findIndex((m) => m.id === watermarkId)
  // If the watermark aged out of the loaded window, everything in the window is newer.
  const start = idx >= 0 ? idx + 1 : 0
  for (let i = start; i < messages.length; i++) {
    const m = messages[i]
    if ((m.role === 'user' || m.role === 'agent') && !m.streaming && m.content.trim()) {
      return true
    }
  }
  return false
}

/** Count logical user/agent turns in a prior message slice (for HTTP native-hydrate dividers). */
export function countPriorTurns(messages: readonly ChatMessage[]): number {
  let turns = 0
  let inTurn = false
  for (const m of messages) {
    if (m.role === 'user' && m.content.trim()) {
      turns++
      inTurn = true
    } else if (m.role === 'agent' && !m.streaming && m.content.trim()) {
      if (!inTurn) turns++
      inTurn = false
    }
  }
  return turns
}

/**
 * Request structured handoff context from main (`chat:buildHandoffContext`) and
 * surface degraded fallbacks or IPC errors as non-blocking toasts (AH11).
 * Shared by `useChatSend.ts` and `useKickoff.ts` so no second transcript builder exists.
 */
export async function requestHandoffContext(opts: {
  conversationId: string
  agent: Pick<AgentConfig, 'brand' | 'model' | 'label' | 'capability'>
  sinceMessageId?: string
  excludeFromMessageId?: string
  onRetry?: () => void
  /** Throw instead of reporting: the caller won't send without the context. */
  required?: boolean
}): Promise<BuildHandoffResult | null> {
  const effectiveBrand: AgentBrand = opts.agent.brand ?? 'claude'
  const buildActions = (): Array<{ label: string; icon?: string; onClick: () => void }> => {
    const actions: Array<{ label: string; icon?: string; onClick: () => void }> = []
    if (opts.onRetry) {
      actions.push({ label: 'Retry', icon: 'i-tabler-rotate', onClick: opts.onRetry })
    }
    actions.push({
      label: 'Open settings',
      icon: 'i-tabler-settings',
      onClick: () => openSettingsAt({ section: 'chat' })
    })
    return actions
  }

  try {
    const result = await window.api.chatBuildHandoffContext({
      conversationId: opts.conversationId,
      targetBrand: effectiveBrand,
      ...(opts.agent.model && { targetModel: opts.agent.model }),
      targetAgentLabel: opts.agent.label,
      ...(opts.agent.capability?.contextWindowTokens && {
        targetContextLimit: opts.agent.capability.contextWindowTokens
      }),
      ...(opts.sinceMessageId && { sinceMessageId: opts.sinceMessageId }),
      ...(opts.excludeFromMessageId && { excludeFromMessageId: opts.excludeFromMessageId })
    })
    if (result.degraded) {
      notifyError({
        title: 'Handoff summary fell back to a compact digest',
        description:
          result.warning ??
          'The summary model was unavailable, so Kleron carried over a truncated transcript instead.',
        reportable: false,
        actions: buildActions()
      })
    }
    return result
  } catch (err) {
    if (opts.required) throw err
    notifyError({
      title: "Couldn't build handoff context",
      description: 'Your message was sent without prior context from the previous agent.',
      error: err,
      actions: buildActions()
    })
    return null
  }
}
