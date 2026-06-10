import { useSettingsStore } from '../stores/settings'

export type OllamaFeature = 'insights' | 'tabNaming' | 'commitDraft' | 'chatTitle'

export interface OllamaError {
  type: string
  message: string
  model?: string
}

export interface UseOllamaReturn {
  generate: (
    prompt: string,
    feature: OllamaFeature,
    options?: { format?: 'json' }
  ) => Promise<string>
  chat: (
    messages: Array<{ role: string; content: string }>,
    feature: OllamaFeature,
    options?: { format?: 'json' }
  ) => Promise<string>
  listModels: () => Promise<Array<{ name: string; size: number; modified_at: string }>>
  modelFor: (feature: OllamaFeature) => string
}

export function useOllama(): UseOllamaReturn {
  const settingsStore = useSettingsStore()

  function modelFor(feature: OllamaFeature): string {
    const overrides = settingsStore.get('ollama.models') as Record<string, string>
    return overrides?.[feature] || (settingsStore.get('ollama.model') as string) || 'llama3.2'
  }

  async function generate(
    prompt: string,
    feature: OllamaFeature,
    options?: { format?: 'json' }
  ): Promise<string> {
    const model = modelFor(feature)
    const res = await window.api.ollamaGenerate(prompt, model, options?.format)
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  async function chat(
    messages: Array<{ role: string; content: string }>,
    feature: OllamaFeature,
    options?: { format?: 'json' }
  ): Promise<string> {
    const model = modelFor(feature)
    const res = await window.api.ollamaChat(messages, model, options?.format)
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  async function listModels(): Promise<Array<{ name: string; size: number; modified_at: string }>> {
    const res = await window.api.ollamaListModels()
    if (!res.ok) throw new OllamaCallError(res.error)
    return res.result
  }

  return { generate, chat, listModels, modelFor }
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
