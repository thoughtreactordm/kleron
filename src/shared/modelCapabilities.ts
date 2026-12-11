export type ModelProvider = 'anthropic' | 'openai' | 'ollama' | 'cursor'

export type ModelTransport =
  'cli-claude' | 'cli-codex' | 'cli-cursor' | 'ollama-api' | 'openai-responses'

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

// Astra doesn't take `none` (absent from both the Codex and Cursor catalogs).
const OPENAI_ASTRA_REASONING_EFFORTS = OPENAI_56_REASONING_EFFORTS.filter((e) => e !== 'none')

/** A GPT-6-generation Codex model: 1.05M context, 128K output, reasoning + vision. */
function gpt6(model: string, label: string, note: string): ModelCapability {
  return {
    provider: 'openai',
    model,
    label,
    transport: 'cli-codex',
    supportsReasoningEffort: true,
    reasoningEfforts: model.includes('astra')
      ? OPENAI_ASTRA_REASONING_EFFORTS
      : OPENAI_56_REASONING_EFFORTS,
    supportsVerbosity: true,
    supportsVisionInput: true,
    supportsToolUse: true,
    supportsResume: true,
    contextWindowTokens: 1_050_000,
    maxOutputTokens: 128_000,
    productionRecommended: true,
    notes: [note]
  }
}

export const OPENAI_MODEL_CAPABILITIES: Record<string, ModelCapability> = {
  'gpt-6.3-astra': gpt6(
    'gpt-6.3-astra',
    'GPT 6.3 Astra',
    'Flagship GPT-6 model (Dec 2026); adds persistent mode in Codex and the Responses API.'
  ),
  'gpt-6.2-astra': gpt6('gpt-6.2-astra', 'GPT 6.2 Astra', 'Previous GPT-6 flagship.'),
  'gpt-6-astra': gpt6('gpt-6-astra', 'GPT 6 Astra', 'Original GPT-6 flagship.'),
  'gpt-6-astra-pro': gpt6(
    'gpt-6-astra-pro',
    'GPT 6 Astra Pro',
    'Highest-capability GPT-6 tier for the hardest reasoning and coding tasks.'
  ),
  'gpt-6.2-sol': gpt6(
    'gpt-6.2-sol',
    'GPT 6.2 Sol',
    'Near-Astra GPT-6 model for complex coding and professional work at lower cost.'
  ),
  'gpt-6.1-sol': gpt6('gpt-6.1-sol', 'GPT 6.1 Sol', 'Previous GPT-6 Sol release.'),
  'gpt-6-sol': gpt6('gpt-6-sol', 'GPT 6 Sol', 'GPT-6 model that balances intelligence and cost.'),
  'gpt-6.1-terra': gpt6(
    'gpt-6.1-terra',
    'GPT 6.1 Terra',
    'Mid-tier GPT-6 model between Sol and Luna on cost.'
  ),
  'gpt-6-luna': gpt6(
    'gpt-6-luna',
    'GPT 6 Luna',
    'GPT-6 model optimized for cost-sensitive workloads.'
  ),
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
