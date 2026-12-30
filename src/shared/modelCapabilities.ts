import type { AgentBrand } from './adapters/types'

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

/**
 * Windows by model family. A family matches anywhere in the id, since ids carry dates, regions and
 * vendor prefixes.
 */
const FAMILY_WINDOWS: Partial<Record<AgentBrand, Record<string, number>>> = {
  // Opus 4.6 is absent on purpose: it is 200k unless its `[1m]` variant is chosen.
  claude: {
    'opus-5': 1_000_000,
    'opus-4-8': 1_000_000,
    'opus-4-7': 1_000_000,
    'sonnet-5': 1_000_000,
    'haiku-5': 1_000_000,
    fable: 1_000_000
  },
  // Only the models that https://platform.kimi.ai/docs/pricing/chat gives a window for.
  kimi: {
    'kimi-k3': 1_048_576,
    'kimi-k2.7': 262_144,
    'kimi-k2.6': 262_144
  }
}

/**
 * `--model haiku` and the like. From CLI 2.1.294 all three resolve to 1M models; an older CLI's
 * smaller window is corrected by its first result.
 */
const CLAUDE_ALIASES = new Set(['opus', 'sonnet', 'haiku'])

/** A model's documented context window in tokens; undefined when Kleron doesn't know it. */
export function contextWindowFor(brand: AgentBrand, model: string): number | undefined {
  if (brand === 'openai') return getOpenAIModelCapability(model)?.contextWindowTokens
  if (brand === 'claude' && CLAUDE_ALIASES.has(model)) return 1_000_000
  return Object.entries(FAMILY_WINDOWS[brand] ?? {}).find(([family]) => model.includes(family))?.[1]
}

export function normalizeReasoningEffort(
  capability: ModelCapability | undefined,
  effort: ReasoningEffort | null | undefined
): ReasoningEffort | null {
  if (!effort) return null
  if (!capability?.supportsReasoningEffort) return null
  return capability.reasoningEfforts.includes(effort) ? effort : null
}
