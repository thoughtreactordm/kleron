/** Selectable OpenRouter model as returned by `GET /api/v1/models`. */
export interface OpenRouterModelInfo {
  id: string
  label: string
  /** `supported_parameters` includes `"tools"`. */
  tools: boolean
  /** Architecture advertises image input. */
  vision: boolean
}

/**
 * Curated shortlist shown for the OpenRouter brand *before the user searches*.
 * OpenRouter exposes 400+ models; dumping the whole catalog alpha-by-brand is
 * noise. This is a hand-picked spread — one or two flagship/workhorse models
 * across a wide range of labs — so the default view reads as a considered menu
 * while the full catalog stays one keystroke away via search.
 *
 * Matched against the live catalog by exact id: entries missing from the fetch
 * (a model retired, an id renamed) are silently skipped, and if *none* match
 * the picker falls back to the full alpha list. Order here is the display order.
 * Revisit periodically as labs ship new flagships.
 */
export const OPENROUTER_FEATURED_MODELS: readonly string[] = [
  // Anthropic
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5',
  // OpenAI
  'openai/gpt-6-astra',
  'openai/gpt-5.3-codex',
  // Google
  'google/gemini-3.1-pro-preview',
  'google/gemini-3.8-flash',
  // xAI
  'x-ai/grok-4.6',
  // DeepSeek
  'deepseek/deepseek-v4-pro-0813',
  // Qwen
  'qwen/qwen3.8-max-0902',
  'qwen/qwen3-coder',
  // Moonshot (Kimi)
  'moonshotai/kimi-k3',
  // Z.ai (GLM)
  'z-ai/glm-5.3',
  // Mistral
  'mistralai/mistral-large-2512',
  // Meta (Llama)
  'meta-llama/llama-4-maverick',
  // MiniMax
  'minimax/minimax-m3',
  // Cohere
  'cohere/command-a',
  // Amazon
  'amazon/nova-premier-v1',
  // NVIDIA
  'nvidia/nemotron-3-ultra-550b-a55b'
]
