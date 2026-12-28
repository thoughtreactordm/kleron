/**
 * Shortlist shown before search. Ids differ from OpenRouter's (`spacexai/` for xAI, `zai/` for
 * GLM, `alibaba/` for Qwen). Matched by exact id: missing entries are skipped, and if none match
 * the picker falls back to the full alpha list. Order is display order.
 */
export const VERCEL_GATEWAY_FEATURED_MODELS: readonly string[] = [
  'anthropic/claude-opus-5.6',
  'anthropic/claude-sonnet-5.6',
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  'openai/gpt-6.3-astra',
  'openai/gpt-6.2-sol',
  'openai/gpt-5.3-codex',
  'google/gemini-3.1-pro-preview',
  'google/gemini-3.8-flash',
  'spacexai/grok-4.7',
  'deepseek/deepseek-v4-pro-0813',
  'alibaba/qwen3.8-max-0902',
  'alibaba/qwen3-coder',
  'moonshotai/kimi-k3',
  'zai/glm-5.3',
  'mistral/mistral-large-3',
  'meta/llama-4-maverick',
  'minimax/minimax-m3',
  'cohere/command-a',
  'amazon/nova-pro',
  'nvidia/nemotron-3-ultra-550b-a55b'
]
