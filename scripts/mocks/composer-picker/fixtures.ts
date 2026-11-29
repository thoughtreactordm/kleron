// Fixture models and the shared composer state every flow reads and writes.
import { computed, reactive } from 'vue'

export type Effort = 'default' | 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultracode'
export type Mode = 'default' | 'auto' | 'plan'

export interface Brand {
  id: string
  label: string
  icon: string
}
export interface Model {
  id: string
  brand: string
  label: string
  raw: string
  effort: Effort[] | null
  modes: Mode[]
  caps: ('vision' | 'tools' | 'effort')[]
  ctx?: boolean
}

export const BRANDS: Brand[] = [
  { id: 'claude', label: 'Anthropic', icon: 'simple-icons:anthropic' },
  { id: 'openai', label: 'OpenAI', icon: 'simple-icons:openai' },
  { id: 'openrouter', label: 'OpenRouter', icon: 'simple-icons:openrouter' },
  { id: 'ollama', label: 'Ollama', icon: 'simple-icons:ollama' }
]

const ALL: Effort[] = ['default', 'none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultracode']
export const MODELS: Model[] = [
  {
    id: 'claude:opus',
    brand: 'claude',
    label: 'Opus 5.5',
    raw: 'claude-opus-5-5',
    effort: ALL,
    modes: ['default', 'auto', 'plan'],
    caps: ['vision', 'tools', 'effort']
  },
  {
    id: 'claude:sonnet',
    brand: 'claude',
    label: 'Sonnet 5.5',
    raw: 'claude-sonnet-5-5',
    effort: ALL,
    modes: ['default', 'auto', 'plan'],
    caps: ['vision', 'tools', 'effort']
  },
  {
    id: 'claude:haiku',
    brand: 'claude',
    label: 'Haiku 5.5',
    raw: 'claude-haiku-5-5',
    effort: ['default', 'none', 'low', 'medium', 'high'],
    modes: ['default', 'auto', 'plan'],
    caps: ['vision', 'tools', 'effort']
  },
  {
    id: 'openai:astra',
    brand: 'openai',
    label: 'GPT-6 Astra',
    raw: 'gpt-6-astra',
    effort: ['default', 'low', 'medium', 'high', 'xhigh'],
    modes: ['default', 'auto'],
    caps: ['vision', 'tools', 'effort']
  },
  {
    id: 'openai:codex',
    brand: 'openai',
    label: 'GPT-5.3 Codex',
    raw: 'gpt-5.3-codex',
    effort: ['default', 'low', 'medium', 'high', 'xhigh'],
    modes: ['default', 'auto'],
    caps: ['tools', 'effort']
  },
  {
    id: 'or:kimi',
    brand: 'openrouter',
    label: 'Kimi K3',
    raw: 'moonshotai/kimi-k3',
    effort: ['default', 'low', 'medium', 'high'],
    modes: ['default', 'auto', 'plan'],
    caps: ['tools', 'effort']
  },
  {
    id: 'or:glm',
    brand: 'openrouter',
    label: 'GLM 5.3',
    raw: 'z-ai/glm-5.3',
    effort: null,
    modes: ['default', 'auto', 'plan'],
    caps: ['tools']
  },
  {
    id: 'ollama:gemma',
    brand: 'ollama',
    label: 'Gemma 4',
    raw: 'gemma4:latest',
    effort: null,
    modes: ['default'],
    caps: ['vision'],
    ctx: true
  },
  {
    id: 'ollama:qwen',
    brand: 'ollama',
    label: 'Qwen3 Coder',
    raw: 'qwen3-coder:30b',
    effort: null,
    modes: ['default', 'plan'],
    caps: ['tools'],
    ctx: true
  }
]

export const EFFORT_LABEL: Record<Effort, string> = {
  default: 'Default',
  none: 'None',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'XHigh',
  max: 'Max',
  ultracode: 'Ultracode'
}
export const EFFORT_HINT: Record<Effort, string> = {
  default: "The CLI's own default",
  none: 'No extended thinking',
  low: 'Quick, light reasoning',
  medium: 'Balanced',
  high: 'Thorough on hard problems',
  xhigh: 'Very thorough, slower',
  max: 'Maximum thinking budget',
  ultracode: 'Long autonomous coding runs'
}
// Same table as ComposerControlsCluster's permission modes.
export const MODES: Record<
  Mode,
  { label: string; icon: string; color: 'neutral' | 'primary' | 'warning'; hint: string }
> = {
  default: {
    label: 'Default',
    icon: 'i-lucide-shield-check',
    color: 'neutral',
    hint: 'Ask before each file edit, command, or tool use.'
  },
  auto: {
    label: 'Auto',
    icon: 'i-lucide-zap',
    color: 'primary',
    hint: 'Run tools without prompting. Questions still surface.'
  },
  plan: {
    label: 'Plan',
    icon: 'i-lucide-clipboard-list',
    color: 'warning',
    hint: 'Research and present a plan for approval before executing.'
  }
}
export const CAP_BADGES = {
  vision: { key: 'vision', icon: 'i-lucide-eye', tooltip: 'Vision / image input' },
  tools: { key: 'tools', icon: 'i-lucide-wrench', tooltip: 'Tool use' },
  effort: { key: 'effort', icon: 'i-lucide-brain', tooltip: 'Adjustable reasoning effort' }
}
export const CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072]
export const ctxLabel = (v: number): string => `${v / 1024}k`
export const brandOf = (id: string): Brand => BRANDS.find((b) => b.id === id)!

export const state = reactive({
  modelId: 'claude:opus',
  effortByModel: { 'claude:opus': 'high' } as Record<string, Effort>,
  mode: 'plan' as Mode,
  ctx: 2,
  streaming: false,
  compact: false,
  recent: ['claude:sonnet', 'openai:codex', 'ollama:qwen']
})

export const model = computed(() => MODELS.find((m) => m.id === state.modelId)!)
export const effort = computed<Effort>({
  get: () => state.effortByModel[state.modelId] ?? 'default',
  set: (v) => (state.effortByModel[state.modelId] = v)
})
/** The stored mode, or the model's first mode when it doesn't support the stored one. */
export const mode = computed<Mode>({
  get: () => (model.value.modes.includes(state.mode) ? state.mode : model.value.modes[0]),
  set: (v) => (state.mode = v)
})
export function pickModel(id: string): void {
  if (state.streaming || id === state.modelId) return
  state.recent = [
    state.modelId,
    ...state.recent.filter((r) => r !== id && r !== state.modelId)
  ].slice(0, 3)
  state.modelId = id
}
