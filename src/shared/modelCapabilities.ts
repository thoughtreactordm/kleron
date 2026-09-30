export type ModelProvider = 'anthropic' | 'openai' | 'ollama' | 'cursor'

export type ModelTransport =
  | 'cli-claude'
  | 'cli-codex'
  | 'cli-cursor'
  | 'ollama-api'
  | 'openai-responses'

export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode'

export interface ModelCapability {
  provider: ModelProvider
  model: string
  label: string
  transport: ModelTransport
  supportsReasoningEffort: boolean
  reasoningEfforts: ReasoningEffort[]
  supportsVerbosity: boolean
  supportsVisionInput: boolean
  supportsToolUse: boolean
  supportsResume: boolean
  contextWindowTokens?: number
  maxOutputTokens?: number
  floatingAlias?: boolean
  productionRecommended?: boolean
  notes?: string[]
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

export const OPENAI_MODEL_CAPABILITIES: Record<string, ModelCapability> = {
  'gpt-6-astra': {
    provider: 'openai',
    model: 'gpt-6-astra',
    label: 'GPT 6 Astra',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: ['Flagship GPT-6 model for complex reasoning and coding.']
  },
  'gpt-6-astra-pro': {
    provider: 'openai',
    model: 'gpt-6-astra-pro',
    label: 'GPT 6 Astra Pro',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: ['Highest-capability GPT-6 tier for the hardest reasoning and coding tasks.']
  },
  'gpt-6.1-sol': {
    provider: 'openai',
    model: 'gpt-6.1-sol',
    label: 'GPT 6.1 Sol',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: ['Near-Astra GPT-6 model for complex coding and professional work at lower cost.']
  },
  'gpt-6-sol': {
    provider: 'openai',
    model: 'gpt-6-sol',
    label: 'GPT 6 Sol',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: ['GPT-6 model that balances intelligence and cost.']
  },
  'gpt-5.6-sol': {
    provider: 'openai',
    model: 'gpt-5.6-sol',
    label: 'GPT 5.6 Sol',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: ['Flagship GPT-5.6 model for complex reasoning and coding.']
  },
  'gpt-5.6-terra': {
    provider: 'openai',
    model: 'gpt-5.6-terra',
    label: 'GPT 5.6 Terra',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: ['GPT-5.6 model that balances intelligence and cost.']
  },
  'gpt-5.6-luna': {
    provider: 'openai',
    model: 'gpt-5.6-luna',
    label: 'GPT 5.6 Luna',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: ['GPT-5.6 model optimized for cost-sensitive workloads.']
  },
  'gpt-5.6': {
    provider: 'openai',
    model: 'gpt-5.6',
    label: 'GPT 5.6',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    floatingAlias: true,
    productionRecommended: true,
    notes: ['Alias that routes to GPT 5.6 Sol.']
  },
  'gpt-5.5': {
    provider: 'openai',
    model: 'gpt-5.5',
    label: 'GPT 5.5',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: [
      'Use Responses API for first-class ChatGPT reasoning, tools, multimodal input, and state.'
    ]
  },
  'gpt-5.4-pro': {
    provider: 'openai',
    model: 'gpt-5.4-pro',
    label: 'GPT 5.4 Pro',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true
  },
  'gpt-5.4': {
    provider: 'openai',
    model: 'gpt-5.4',
    label: 'GPT 5.4',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_000_000,
    maxOutputTokens: 128_000
  },
  'gpt-5.4-mini': {
    provider: 'openai',
    model: 'gpt-5.4-mini',
    label: 'GPT 5.4 Mini',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 400_000,
    maxOutputTokens: 128_000
  },
  'gpt-5.3-codex': {
    provider: 'openai',
    model: 'gpt-5.3-codex',
    label: 'GPT 5.3 Codex',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: false,
    supportsToolUse: true,
    supportsResume: true,
    notes: ['Codex-optimized coding model; verify availability with the Codex CLI.']
  },
  'gpt-5.2': {
    provider: 'openai',
    model: 'gpt-5.2',
    label: 'GPT 5.2',
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true
  },
  'chat-latest': {
    provider: 'openai',
    model: 'chat-latest',
    label: 'ChatGPT Latest',
    transport: 'openai-responses',
    supportsReasoningEffort: true,
    reasoningEfforts: OPENAI_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 400_000,
    maxOutputTokens: 128_000,
    floatingAlias: true,
    productionRecommended: false,
    notes: ['Floating ChatGPT alias; prefer pinned production model IDs for stable behavior.']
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
