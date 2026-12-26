import type { AgentBrand } from '@shared/adapters/types'
import { agentBrandLabel } from '@shared/agentBrands'
import type { HandoffDeliveryMode, HandoffDividerPart } from '@shared/chat'
import type { HandoffModeSetting } from '@shared/chatHandoff'
import type { AgentConfig, ChatMessage } from '@renderer/types'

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
  const lastModel = lastAgentMsg.model?.trim() || undefined
  const targetModel = input.selectedAgent.model?.trim() || undefined
  const fromLabel =
    lastAgentMsg.agentLabel?.trim() || (lastBrand ? agentBrandLabel(lastBrand) : 'previous agent')
  const toLabel = input.selectedAgent.label

  let differs = false
  if (lastBrand && targetBrand && lastBrand !== targetBrand) {
    differs = true
  } else if (lastModel && targetModel && lastModel !== targetModel) {
    differs = true
  } else if ((!lastModel || !targetModel) && lastAgentMsg.agentLabel?.trim()) {
    differs = lastAgentMsg.agentLabel.trim() !== toLabel
  }

  if (!differs) return null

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
