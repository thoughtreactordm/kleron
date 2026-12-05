import { useSettingsStore } from '../stores/settings'

export type OllamaFeature = 'tabNaming' | 'commitDraft' | 'chatTitle'

export interface OllamaError {
  type: string
  message: string
  model?: string
}

export interface UseOllamaReturn {
  generate: (
    prompt: string,
    feature: OllamaFeature,
    options?: { format?: 'json'; images?: string[] }
  ) => Promise<string>
  chat: (
    messages: Array<{ role: string; content: string }>,
    feature: OllamaFeature,
    options?: { format?: 'json' }
  ) => Promise<string>
  listModels: () => Promise<Array<{ name: string; size: number; modified_at: string }>>
  modelFor: (feature: OllamaFeature) => string
  resolveModelFor: (feature: OllamaFeature) => Promise<string>
}

/** The model helper features (chat titles, tab names, commit drafts) use when none is set. */
export const DEFAULT_HELPER_MODEL = 'gemma3:4b'

/** Ollama lists untagged models as `<name>:latest`. */
function sameModel(a: string, b: string): boolean {
  const norm = (m: string): string => (m.includes(':') ? m : `${m}:latest`)
  return norm(a) === norm(b)
}

/**
 * The configured model when it is installed, else the default helper model,
 * else the smallest installed one, so helper features keep working when the
 * setting names a missing model. Embedding models are skipped, since they
 * cannot generate text. With nothing usable installed it returns the
 * configured model and the call reports Ollama's own error.
 */
export function pickInstalledModel(
  configured: string,
  installed: Array<{ name: string; size: number }>
): string {
  if (installed.length === 0 || installed.some((m) => sameModel(m.name, configured)))
    return configured
  if (installed.some((m) => sameModel(m.name, DEFAULT_HELPER_MODEL))) return DEFAULT_HELPER_MODEL
  const usable = installed.filter((m) => !/embed/i.test(m.name))
  if (usable.length === 0) return configured
  return usable.reduce((min, m) => (m.size < min.size ? m : min)).name
}

export function useOllama(): UseOllamaReturn {
  const settingsStore = useSettingsStore()

  function modelFor(feature: OllamaFeature): string {
    const overrides = settingsStore.get('ollama.models') as Record<string, string>
    return (
      overrides?.[feature] || (settingsStore.get('ollama.model') as string) || DEFAULT_HELPER_MODEL
    )
  }

  async function resolveModelFor(feature: OllamaFeature): Promise<string> {
    const configured = modelFor(feature)
    const res = await window.api.ollamaListModels().catch(() => null)
    return res?.ok ? pickInstalledModel(configured, res.result) : configured
  }

  async function generate(
    prompt: string,
    feature: OllamaFeature,
    options?: { format?: 'json'; images?: string[] }
  ): Promise<string> {
    const model = await resolveModelFor(feature)
    const res = await window.api.ollamaGenerate(prompt, model, options?.format, options?.images)
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  async function chat(
    messages: Array<{ role: string; content: string }>,
    feature: OllamaFeature,
    options?: { format?: 'json' }
  ): Promise<string> {
    const model = await resolveModelFor(feature)
    const res = await window.api.ollamaChat(messages, model, options?.format)
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  async function listModels(): Promise<Array<{ name: string; size: number; modified_at: string }>> {
    const res = await window.api.ollamaListModels()
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  return { generate, chat, listModels, modelFor, resolveModelFor }
}

export class OllamaCallError extends Error {
  type: string
  model?: string

  constructor(error: OllamaError) {
    super(error.message)
    this.name = 'OllamaCallError'
    this.type = error.type
    this.model = error.model
  }
}
