import { ollamaModelKey } from '@shared/ollamaRuntime'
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
  listModels: () => Promise<Array<{ name: string; size: number; modified_at: string }>>
  modelFor: (feature: OllamaFeature) => string
  resolveModelFor: (feature: OllamaFeature) => Promise<string>
}

/** The model helper features (chat titles, tab names, commit drafts) use when none is set. */
export const DEFAULT_HELPER_MODEL = 'gemma3:4b'

/**
 * The configured model if it is installed, else the default helper model, else the smallest
 * one that isn't for embeddings. With nothing usable installed it returns the configured
 * model, so the call reports Ollama's own error.
 */
export function pickInstalledModel(
  configured: string,
  installed: Array<{ name: string; size: number }>
): string {
  const configuredKey = ollamaModelKey(configured)
  if (installed.length === 0 || installed.some((m) => ollamaModelKey(m.name) === configuredKey))
    return configured
  const defaultKey = ollamaModelKey(DEFAULT_HELPER_MODEL)
  if (installed.some((m) => ollamaModelKey(m.name) === defaultKey)) return DEFAULT_HELPER_MODEL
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
    if (settingsStore.get('ollama.enabled') === false) return configured
    const res = await window.api.ollamaListModels().catch(() => null)
    if (!res?.ok) return configured
    return pickInstalledModel(
      configured,
      res.result.filter((m) => !m.quarantined)
    )
  }

  async function generate(
    prompt: string,
    feature: OllamaFeature,
    options?: { format?: 'json'; images?: string[] }
  ): Promise<string> {
    if (settingsStore.get('ollama.enabled') === false) {
      throw new OllamaCallError({
        type: 'OLLAMA_DISABLED',
        message: 'Local models are turned off. Turn them on in Settings → Local Models.'
      })
    }
    const model = await resolveModelFor(feature)
    const res = await window.api.ollamaGenerate(prompt, model, options?.format, options?.images)
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  async function listModels(): Promise<Array<{ name: string; size: number; modified_at: string }>> {
    const res = await window.api.ollamaListModels()
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  return { generate, listModels, modelFor, resolveModelFor }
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
