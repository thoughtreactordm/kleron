// ollamaRuntime.ts — the runtime to apply to one Ollama request: the model's
// stored profile (`ollama.modelProfiles`) resolved against the caller's global
// fallbacks and what `/api/show` reports about the model.
import { settingsService } from './SettingsService'
import { ollamaService } from './OllamaService'
import { ollamaKeepAliveValue } from '@shared/ollama'
import {
  delegateCtxSettingValue,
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
  override?: OllamaRuntimeOverride,
  defaults?: OllamaRuntimeOverride
): Promise<ResolvedOllamaRuntime> {
  const profiles = ollamaModelProfiles()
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
    override,
    defaults
  )
}

function readSetting(key: 'ollama.modelProfiles' | 'ollama.numCtx' | 'ollama.keepAlive'): unknown {
  try {
    return settingsService.get(key)
  } catch {
    return undefined
  }
}

export function ollamaModelProfiles(): unknown {
  return readSetting('ollama.modelProfiles')
}

export function delegateRuntimeLayers(steeringRuntime?: OllamaRuntimeOverride): {
  fallbacks: OllamaRuntimeFallbacks
  defaults: OllamaRuntimeOverride
} {
  return {
    fallbacks: {
      numCtx: delegateCtxSettingValue(readSetting('ollama.numCtx')),
      keepAlive: ollamaKeepAliveValue(readSetting('ollama.keepAlive'))
    },
    defaults: steeringRuntime ?? {}
  }
}

export function appliedOllamaRuntime(resolved: ResolvedOllamaRuntime): OllamaRuntimeOverride {
  const think =
    resolved.think === undefined
      ? undefined
      : resolved.think === false
        ? ('off' as const)
        : resolved.think === true
          ? ('on' as const)
          : resolved.think
  return {
    ...(resolved.numCtx !== undefined && { numCtx: resolved.numCtx }),
    ...(resolved.numPredict !== undefined && { numPredict: resolved.numPredict }),
    ...(think !== undefined && { think })
  }
}
