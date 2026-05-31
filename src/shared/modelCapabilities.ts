export type ModelProvider = 'anthropic' | 'google' | 'openai' | 'pi' | 'ollama' | 'cursor'

export type ModelTransport =
  | 'cli-claude'
  | 'cli-codex'
  | 'cli-gemini'
  | 'cli-pi'
  | 'cli-cursor'
  | 'ollama-api'
  | 'openai-responses'

export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode'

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

export const OPENAI_MODEL_CAPABILITIES: Record<string, ModelCapability> = {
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
  const bareModel = model.startsWith('openai/') ? model.slice('openai/'.length) : model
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
