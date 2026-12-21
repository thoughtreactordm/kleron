/**
 * Curated shortlist shown for the Vercel AI Gateway brand *before the user
 * searches* — same spread as {@link OPENROUTER_FEATURED_MODELS}, but Gateway
 * slugs differ from OpenRouter's (e.g. `spacexai/` for xAI, `zai/` for GLM,
 * `alibaba/` for Qwen), so the ids are not shared.
 *
 * Matched against the live catalog by exact id: entries missing from the fetch
 * are silently skipped, and if *none* match the picker falls back to the full
 * alpha list. Order here is the display order. Verified against the live
 * `GET /v1/models` on 2026-09-23.
 */
export const VERCEL_GATEWAY_FEATURED_MODELS: readonly string[] = [
  // Anthropic
  'anthropic/claude-opus-5.6',
  'anthropic/claude-sonnet-5.6',
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  // OpenAI
  'openai/gpt-6.3-astra',
  'openai/gpt-6.2-sol',
  'openai/gpt-5.3-codex',
  // Google
  'google/gemini-3.1-pro-preview',
  'google/gemini-3.8-flash',
  // xAI
  'spacexai/grok-4.7',
  // DeepSeek
  'deepseek/deepseek-v4-pro-0813',
  // Qwen
  'alibaba/qwen3.8-max-0902',
  'alibaba/qwen3-coder',
  // Moonshot (Kimi)
  'moonshotai/kimi-k3',
  // Z.ai (GLM)
  'zai/glm-5.3',
  // Mistral
  'mistral/mistral-large-3',
  // Meta (Llama)
  'meta/llama-4-maverick',
  // MiniMax
  'minimax/minimax-m3',
  // Cohere
  'cohere/command-a',
  // Amazon
  'amazon/nova-pro',
  // NVIDIA
  'nvidia/nemotron-3-ultra-550b-a55b'
]
