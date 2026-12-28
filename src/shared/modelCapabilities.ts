export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode'

export interface ModelCapability {
  supportsReasoningEffort: boolean
  reasoningEfforts: ReasoningEffort[]
  supportsVisionInput: boolean
  supportsToolUse: boolean
  supportsResume: boolean
  contextWindowTokens?: number
}

const OPENAI_REASONING_EFFORTS: ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh']
const OPENAI_56_REASONING_EFFORTS: ReasoningEffort[] = [
  'none',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
]

// Astra doesn't take `none` (absent from both the Codex and Cursor catalogs).
const OPENAI_ASTRA_REASONING_EFFORTS = OPENAI_56_REASONING_EFFORTS.filter((e) => e !== 'none')

/** A GPT-6-generation Codex model: 1.05M context, reasoning + vision. */
function gpt6(model: string): ModelCapability {
  return {
    supportsReasoningEffort: true,
    reasoningEfforts: model.includes('astra')
      ? OPENAI_ASTRA_REASONING_EFFORTS
      : OPENAI_56_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000
  }
}

export const OPENAI_MODEL_CAPABILITIES: Record<string, ModelCapability> = {
  'gpt-6.3-astra': gpt6('gpt-6.3-astra'),
  'gpt-6.2-astra': gpt6('gpt-6.2-astra'),
  'gpt-6-astra': gpt6('gpt-6-astra'),
  'gpt-6-astra-pro': gpt6('gpt-6-astra-pro'),
  'gpt-6.2-sol': gpt6('gpt-6.2-sol'),
  'gpt-6.1-sol': gpt6('gpt-6.1-sol'),
  'gpt-6-sol': gpt6('gpt-6-sol'),
  'gpt-6.1-terra': gpt6('gpt-6.1-terra'),
  'gpt-6-luna': gpt6('gpt-6-luna'),
  'gpt-5.6-sol': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000
  },
  'gpt-5.6-terra': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000
  },
  'gpt-5.6-luna': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000
  },
  'gpt-5.6': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000
  },
  'gpt-5.5': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_000_000
  },
  'gpt-5.4-pro': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true
  },
  'gpt-5.4': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_000_000
  },
  'gpt-5.4-mini': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 400_000
  },
  'gpt-5.3-codex': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVisionInput: false,
    supportsToolUse: true,
    supportsResume: true
  },
  'gpt-5.2': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true
  },
  'chat-latest': {
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 400_000
  }
}

export function getOpenAIModelCapability(model?: string): ModelCapability | undefined {
  if (!model) return undefined
  const bareModel = model.replace(/^openai\//, '').replace(/^openai-codex\//, '')
  return OPENAI_MODEL_CAPABILITIES[bareModel]
}

export function normalizeReasoningEffort(
  capability: ModelCapability | undefined,
  effort: ReasoningEffort | null | undefined
): ReasoningEffort | null {
  if (!effort) return null
  if (!capability?.supportsReasoningEffort) return null
  return capability.reasoningEfforts.includes(effort) ? effort : null
}
