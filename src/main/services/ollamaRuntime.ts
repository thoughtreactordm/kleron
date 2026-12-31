// ollamaRuntime.ts — the runtime to apply to one Ollama request: the model's
// stored profile (`ollama.modelProfiles`) resolved against the caller's global
// fallbacks and what `/api/show` reports about the model.
import { settingsService } from './SettingsService'
import { ollamaService } from './OllamaService'
import type { SettingsSchema } from '@shared/settings'
import {
  delegateCtxSettingValue,
  ollamaModelKey,
  resolveOllamaRuntime,
  type OllamaRuntimeFallbacks,
  type OllamaRuntimeOverride,
  type OllamaSurface,
  type ResolvedOllamaRuntime
} from '@shared/ollamaRuntime'

/**
 * Resolves the runtime for one request to `model` on `surface`: a profile entry overrides the
 * caller's fallbacks. Never rejects: unreadable settings mean no profile, and a failed probe means
 * nothing model-specific is clamped or sent. A per-job `override` beats the profile.
 */
export async function ollamaRuntimeFor(
  model: string,
  surface: OllamaSurface,
  fallbacks: OllamaRuntimeFallbacks = {},
  override?: OllamaRuntimeOverride
): Promise<ResolvedOllamaRuntime> {
  let profiles: unknown
  try {
    profiles = settingsService.get('ollama.modelProfiles')
  } catch {
    // settings unreadable: no profiles, so the fallbacks stand
  }
  const { contextLength, thinking, thinkLevels, layerCount } = await ollamaService.probeModel(model)
  return resolveOllamaRuntime(
    model,
    surface,
    profiles,
    fallbacks,
    {
      contextLength,
      thinking,
      thinkLevels,
      layerCount
    },
    override
  )
}

/**
 * The context `model` is loaded with, when that is at least `need` tokens. Ollama reloads a model
 * and drops its cache whenever the context changes, so a request that can use the loaded one should.
 */
export async function loadedNumCtx(model: string, need = 0): Promise<number | undefined> {
  const loaded = (await ollamaService.listLoadedModels()).find(
    (m) => ollamaModelKey(m.name) === ollamaModelKey(model)
  )?.contextLength
  return loaded !== undefined && loaded >= need ? loaded : undefined
}

/** A chat's context: exactly what the user set, else the loaded one when it has the room. */
export async function chatNumCtx(model: string): Promise<number | undefined> {
  const configured = readNumCtx('ollama.numCtx')
  if (isOverridden('ollama.numCtx')) return configured
  return (await loadedNumCtx(model, configured)) ?? configured
}

function isOverridden(key: keyof SettingsSchema): boolean {
  try {
    return settingsService.getOverrideKeys().includes(key)
  } catch {
    // settings not readable: treat the value as a default
    return false
  }
}

/** The context for delegate jobs: the delegate setting, else the one chats start from. */
export function delegateNumCtx(): number | undefined {
  return readNumCtx('ollama.delegateNumCtx') ?? readNumCtx('ollama.numCtx')
}

function readNumCtx(key: 'ollama.delegateNumCtx' | 'ollama.numCtx'): number | undefined {
  try {
    return delegateCtxSettingValue(settingsService.get(key))
  } catch {
    // settings not readable: leave the context to Ollama
    return undefined
  }
}

/**
 * The chat temperature the user set, or undefined for the model's own. The setting's default suits
 * the gateways: Ollama models ship the temperature they were tuned for, and a lower one makes
 * reasoning models repeat themselves.
 */
export function ollamaChatTemperature(): number | undefined {
  const key = 'agents.httpAgentic.temperature'
  return isOverridden(key) ? settingsService.get(key) : undefined
}
