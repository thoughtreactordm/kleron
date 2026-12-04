// ollamaRuntime.ts — the runtime to apply to one Ollama request: the model's
// stored profile (`ollama.modelProfiles`) resolved against the caller's global
// fallbacks and what `/api/show` reports about the model.
import { settingsService } from './SettingsService'
import { ollamaService } from './OllamaService'
import {
  resolveOllamaRuntime,
  type OllamaRuntimeFallbacks,
  type OllamaRuntimeOverride,
  type OllamaSurface,
  type ResolvedOllamaRuntime
} from '@shared/ollamaRuntime'

/**
 * The runtime for one request to `model` on `surface`. The caller passes the
 * global values it already reads for that surface; a profile entry overrides
 * them. Never rejects: unreadable settings mean no profile, and a failed probe
 * means nothing model-specific is clamped or sent. A per-job `override` beats
 * the profile.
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
