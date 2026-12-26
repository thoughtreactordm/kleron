import type { AgentBrand } from './adapters/types'
import type { HandoffDeliveryMode } from './chat'

export type HandoffModeSetting = 'auto' | 'verbatim' | 'summary'

export interface BuildHandoffRequest {
  conversationId: string
  targetBrand: AgentBrand
  targetModel?: string
  targetAgentLabel: string
  /** Target model's context window in tokens, when known (used to clamp budget). */
  targetContextLimit?: number
  /**
   * When resuming a previously active session (`A -> B -> A`), pass its
   * `<brand>SyncedMsgId` to request a delta-only payload. Omit for a full handoff.
   */
  sinceMessageId?: string
  /** Exclude this message id and anything after it (the in-flight user turn). */
  excludeFromMessageId?: string
  /** Override the user's `chat.handoff.mode` setting for a preview or one-off send. */
  modeOverride?: HandoffModeSetting
}

export interface BuildHandoffResult {
  /** Empty string when there is nothing to inject (e.g. 0 prior/intervening turns). */
  prefix: string
  mode: Exclude<HandoffDeliveryMode, 'native-model-switch'>
  turnsIncluded: number
  estimatedTokens: number
  usedCheckpoint: boolean
  degraded?: boolean
  warning?: string
  /** From-agent attribution inferred from the last agent message before the switch. */
  fromAgentLabel?: string
  fromBrand?: AgentBrand
}
