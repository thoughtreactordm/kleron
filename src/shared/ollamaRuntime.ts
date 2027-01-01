// Per-model Ollama runtime profiles: the stored shape, its normalizer, and the one resolver every
// Ollama request path uses.
import { ollamaKeepAliveValue } from './ollama'
import type { ReasoningEffort } from './modelCapabilities'

export const OLLAMA_THINK_MODES = ['default', 'off', 'on', 'low', 'medium', 'high'] as const
export type OllamaThinkMode = (typeof OLLAMA_THINK_MODES)[number]

/** What `/api/chat` takes for top-level `think`: a boolean, or a level on models with levels. */
export type OllamaThinkSetting = boolean | 'low' | 'medium' | 'high'

export const OLLAMA_SURFACES = ['chat', 'delegate', 'helper'] as const
export type OllamaSurface = (typeof OLLAMA_SURFACES)[number]

/** Knobs a profile may set. Every field is optional: unset = not sent. */
export interface OllamaRuntimeOptions {
  /** Context window, tokens (`options.num_ctx`). */
  numCtx?: number
  /** Layers on the GPU (`options.num_gpu`). Unset = Ollama's automatic fit. */
  numGpu?: number
  /** Output cap in tokens, reasoning included (`options.num_predict`). */
  numPredict?: number
  /** Reasoning: `default` leaves the model's own behaviour. */
  think?: OllamaThinkMode
  /** A number, or `'model'` to send nothing and keep the model's default. */
  temperature?: number | 'model'
  topP?: number
  topK?: number
  minP?: number
  repeatPenalty?: number
  presencePenalty?: number
  seed?: number
  numBatch?: number
  numThread?: number
  /** How long the model stays loaded (`keep_alive`); same values as the `ollama.keepAlive` setting. */
  keepAlive?: string
}

/**
 * The per-job override a `kleron_delegate` call may pass (`runtime`): the top layer, above the
 * surface override and the model profile.
 */
export type OllamaRuntimeOverride = Pick<OllamaRuntimeOptions, 'think' | 'numPredict' | 'numCtx'>

/** One tuned placement: the layer count that was fastest at a context size. */
export interface OllamaPlacement {
  numCtx: number
  /** `null` = automatic placement won. */
  numGpu: number | null
  genTps: number
  promptTps: number
  /** ISO timestamp of the measurement. */
  measuredAt: string
}

export interface OllamaModelProfile extends OllamaRuntimeOptions {
  /** Per-surface overrides applied over the base values above. */
  surfaces?: Partial<Record<OllamaSurface, OllamaRuntimeOptions>>
  /** Written by the tuner; consulted when `numGpu` is unset. */
  placements?: OllamaPlacement[]
  /** Free text shown in the settings row. */
  notes?: string
}

/** Stored under `ollama.modelProfiles`, keyed by installed model name. */
export type OllamaModelProfiles = Record<string, OllamaModelProfile>

/** What `/api/show` tells us that resolution depends on. */
export interface OllamaModelFacts {
  /** Native context window; `num_ctx` is clamped to it. */
  contextLength?: number
  /** `capabilities` includes `"thinking"`. */
  thinking?: boolean
  /** `model_info["<arch>.block_count"] + 1` (the output layer). */
  layerCount?: number
  /** `think` takes `'low' | 'medium' | 'high'` instead of a boolean (gpt-oss). */
  thinkLevels?: boolean
}

/** Global fallbacks the caller reads from settings for the surface. */
export interface OllamaRuntimeFallbacks {
  /** The `ollama.numCtx` setting. */
  numCtx?: number
  /** A floor no profile may go below, e.g. a session that needs a minimum. */
  minNumCtx?: number
  /** The global sampling temperature, chat only. */
  temperature?: number
  /** Already converted by `ollamaKeepAliveValue`. */
  keepAlive?: string | number
  /** What to send when the profile's reasoning mode is `default`. */
  think?: OllamaThinkSetting
}

export interface ResolvedOllamaRuntime {
  numCtx?: number
  numGpu?: number
  numPredict?: number
  /** `undefined` = omit the field; `false`/`true`/level = send it. */
  think?: OllamaThinkSetting
  temperature?: number
  topP?: number
  topK?: number
  minP?: number
  repeatPenalty?: number
  presencePenalty?: number
  seed?: number
  numBatch?: number
  numThread?: number
  keepAlive?: string | number
}

const LIMITS = {
  numCtx: [2048, 1_048_576],
  numGpu: [0, 999],
  numPredict: [16, 131_072],
  temperature: [0, 2],
  topP: [0, 1],
  topK: [0, 1000],
  minP: [0, 1],
  repeatPenalty: [0, 2],
  presencePenalty: [0, 2],
  numBatch: [1, 4096],
  numThread: [1, 256]
} as const

function num(
  v: unknown,
  [min, max]: readonly [number, number],
  integer = false
): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined
  const clamped = Math.min(max, Math.max(min, v))
  return integer ? Math.round(clamped) : clamped
}

/** One options bag with every field typed and in range; unknown fields dropped. */
export function normalizeOllamaRuntimeOptions(raw: unknown): OllamaRuntimeOptions {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: OllamaRuntimeOptions = {}
  const set = <K extends keyof OllamaRuntimeOptions>(k: K, v: OllamaRuntimeOptions[K]): void => {
    if (v !== undefined) out[k] = v
  }
  set('numCtx', num(o.numCtx, LIMITS.numCtx, true))
  set('numGpu', num(o.numGpu, LIMITS.numGpu, true))
  set('numPredict', num(o.numPredict, LIMITS.numPredict, true))
  if (typeof o.think === 'string' && (OLLAMA_THINK_MODES as readonly string[]).includes(o.think)) {
    out.think = o.think as OllamaThinkMode
  }
  set('temperature', o.temperature === 'model' ? 'model' : num(o.temperature, LIMITS.temperature))
  set('topP', num(o.topP, LIMITS.topP))
  set('topK', num(o.topK, LIMITS.topK, true))
  set('minP', num(o.minP, LIMITS.minP))
  set('repeatPenalty', num(o.repeatPenalty, LIMITS.repeatPenalty))
  set('presencePenalty', num(o.presencePenalty, LIMITS.presencePenalty))
  if (typeof o.seed === 'number' && Number.isInteger(o.seed)) out.seed = o.seed
  set('numBatch', num(o.numBatch, LIMITS.numBatch, true))
  set('numThread', num(o.numThread, LIMITS.numThread, true))
  if (typeof o.keepAlive === 'string' && ollamaKeepAliveValue(o.keepAlive.trim()) !== undefined) {
    out.keepAlive = o.keepAlive.trim()
  }
  return out
}

export function normalizeOllamaModelProfile(raw: unknown): OllamaModelProfile {
  const p = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const profile: OllamaModelProfile = normalizeOllamaRuntimeOptions(p)

  const surfacesRaw = (p.surfaces && typeof p.surfaces === 'object' ? p.surfaces : {}) as Record<
    string,
    unknown
  >
  const surfaces: Partial<Record<OllamaSurface, OllamaRuntimeOptions>> = {}
  for (const s of OLLAMA_SURFACES) {
    const opts = normalizeOllamaRuntimeOptions(surfacesRaw[s])
    if (Object.keys(opts).length > 0) surfaces[s] = opts
  }
  if (Object.keys(surfaces).length > 0) profile.surfaces = surfaces

  if (Array.isArray(p.placements)) {
    const placements = p.placements.flatMap((entry): OllamaPlacement[] => {
      const e = (entry && typeof entry === 'object' ? entry : {}) as Record<string, unknown>
      const numCtx = num(e.numCtx, LIMITS.numCtx, true)
      const numGpu = e.numGpu === null ? null : num(e.numGpu, LIMITS.numGpu, true)
      if (numCtx === undefined || numGpu === undefined) return []
      return [
        {
          numCtx,
          numGpu,
          genTps: typeof e.genTps === 'number' ? e.genTps : 0,
          promptTps: typeof e.promptTps === 'number' ? e.promptTps : 0,
          measuredAt: typeof e.measuredAt === 'string' ? e.measuredAt : ''
        }
      ]
    })
    if (placements.length > 0) profile.placements = placements
  }
  if (typeof p.notes === 'string' && p.notes.trim()) profile.notes = p.notes.trim().slice(0, 500)
  return profile
}

/** `name` → `name:latest`, so a profile saved either way matches. */
export function ollamaModelKey(model: string): string {
  const m = model.trim()
  return m.includes(':') ? m : `${m}:latest`
}

export function normalizeOllamaModelProfiles(raw: unknown): OllamaModelProfiles {
  if (!raw || typeof raw !== 'object') return {}
  const out: OllamaModelProfiles = {}
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!name.trim()) continue
    out[ollamaModelKey(name)] = normalizeOllamaModelProfile(value)
  }
  return out
}

function pickPlacement(
  placements: OllamaPlacement[] | undefined,
  numCtx?: number
): number | undefined {
  if (!placements?.length || numCtx === undefined) return undefined
  // One pass, no sort: the placement measured at this size, else at the next size up.
  let chosen: OllamaPlacement | undefined
  for (const p of placements) {
    if (p.numCtx === numCtx) {
      chosen = p
      break
    }
    if (p.numCtx > numCtx && (!chosen || p.numCtx < chosen.numCtx)) chosen = p
  }
  return chosen?.numGpu ?? undefined
}

/** One model's stored profile, normalized, without normalizing every other model's. */
function profileOf(profilesRaw: unknown, model: string): OllamaModelProfile {
  if (!profilesRaw || typeof profilesRaw !== 'object') return {}
  const key = ollamaModelKey(model)
  // The last matching entry wins, as in `normalizeOllamaModelProfiles`.
  let raw: unknown
  for (const [name, value] of Object.entries(profilesRaw as Record<string, unknown>)) {
    if (name.trim() && ollamaModelKey(name) === key) raw = value
  }
  return raw === undefined ? {} : normalizeOllamaModelProfile(raw)
}

/**
 * The runtime for one request. Precedence per field: the per-job `override`, then the
 * profile's override for `surface`, then the profile's base value, then the caller's fallback,
 * then unset (the field is not sent and the model's own default applies).
 */
export function resolveOllamaRuntime(
  model: string,
  surface: OllamaSurface,
  profilesRaw: unknown,
  fallbacks: OllamaRuntimeFallbacks = {},
  facts: OllamaModelFacts = {},
  override?: OllamaRuntimeOverride
): ResolvedOllamaRuntime {
  const profile = profileOf(profilesRaw, model)

  // The override goes through the same normalizer as a stored profile, so a bad value is dropped
  // and a number is clamped; the gpt-oss level mapping below then applies to it as well.
  const merged: OllamaRuntimeOptions = {
    ...profile,
    ...profile.surfaces?.[surface],
    ...normalizeOllamaRuntimeOptions(override)
  }

  let numCtx = merged.numCtx ?? fallbacks.numCtx
  if (typeof fallbacks.minNumCtx === 'number') {
    numCtx = Math.max(numCtx ?? 0, fallbacks.minNumCtx)
  }
  if (numCtx !== undefined && facts.contextLength) numCtx = Math.min(numCtx, facts.contextLength)

  let numGpu = merged.numGpu ?? pickPlacement(profile.placements, numCtx)
  if (numGpu !== undefined && facts.layerCount) numGpu = Math.min(numGpu, facts.layerCount)

  const temperature =
    merged.temperature === 'model' ? undefined : (merged.temperature ?? fallbacks.temperature)

  // A model with levels cannot switch reasoning off: `false` behaves as 'low' and `true` as
  // 'medium' (measured on gpt-oss), so the level is sent by name. Elsewhere a level means on.
  const levels = facts.thinkLevels === true
  const mode = merged.think ?? 'default'
  let think: OllamaThinkSetting | undefined
  if (facts.thinking) {
    if (mode === 'default') think = fallbacks.think
    else if (mode === 'off') think = levels ? 'low' : false
    else if (mode === 'on') think = levels ? 'medium' : true
    else think = levels ? mode : true
  }

  return {
    numCtx,
    numGpu,
    numPredict: merged.numPredict,
    think,
    temperature,
    topP: merged.topP,
    topK: merged.topK,
    minP: merged.minP,
    repeatPenalty: merged.repeatPenalty,
    presencePenalty: merged.presencePenalty,
    seed: merged.seed,
    numBatch: merged.numBatch,
    numThread: merged.numThread,
    keepAlive: ollamaKeepAliveValue(merged.keepAlive) ?? fallbacks.keepAlive
  }
}

/** Effort levels a chat can pick for an Ollama model: off and on, or gpt-oss's three levels. */
export function ollamaThinkEfforts(facts: {
  thinking?: boolean
  thinkLevels?: boolean
}): ReasoningEffort[] {
  if (!facts.thinking) return []
  return facts.thinkLevels ? ['low', 'medium', 'high'] : ['none', 'medium']
}

/** The runtime override for a picked effort; undefined keeps the model's own profile. */
export function ollamaEffortRuntime(
  effort: ReasoningEffort | undefined
): OllamaRuntimeOverride | undefined {
  if (effort === 'none') return { think: 'off' }
  // 'medium' reads as on for a model without levels, see resolveOllamaRuntime.
  if (effort === 'low' || effort === 'medium' || effort === 'high') return { think: effort }
  return undefined
}

/** The `/api/chat` and `/api/generate` fields a resolved runtime contributes. */
export function toOllamaWire(rt: ResolvedOllamaRuntime): {
  options: Record<string, number>
  think?: OllamaThinkSetting
  keep_alive?: string | number
} {
  const options: Record<string, number> = {}
  const put = (key: string, v: number | undefined): void => {
    if (typeof v === 'number' && Number.isFinite(v)) options[key] = v
  }
  put('num_ctx', rt.numCtx)
  put('num_gpu', rt.numGpu)
  put('num_predict', rt.numPredict)
  put('temperature', rt.temperature)
  put('top_p', rt.topP)
  put('top_k', rt.topK)
  put('min_p', rt.minP)
  put('repeat_penalty', rt.repeatPenalty)
  put('presence_penalty', rt.presencePenalty)
  put('seed', rt.seed)
  put('num_batch', rt.numBatch)
  put('num_thread', rt.numThread)
  return {
    options,
    ...(rt.think !== undefined && { think: rt.think }),
    ...(rt.keepAlive !== undefined && { keep_alive: rt.keepAlive })
  }
}

/** A context setting in tokens; 0 is stored for automatic and reads as undefined. */
export function delegateCtxSettingValue(raw: unknown): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined
}

/** Context sizes the profile editor offers, in tokens. */
export const OLLAMA_CTX_STEPS = [2048, 4096, 8192, 16384, 32768, 65536, 131072] as const

/**
 * Every profile with `model`'s entry replaced by `profile`, normalized. An empty profile removes
 * the entry, so "no override" is stored as no key at all.
 */
export function setOllamaModelProfile(
  profilesRaw: unknown,
  model: string,
  profile: unknown
): OllamaModelProfiles {
  const out = normalizeOllamaModelProfiles(profilesRaw)
  const key = ollamaModelKey(model)
  const next = normalizeOllamaModelProfile(profile)
  if (Object.keys(next).length > 0) out[key] = next
  else delete out[key]
  return out
}

/** Short labels for what a profile changes, shown in the installed-model list. */
export function describeOllamaModelProfile(profile: OllamaModelProfile | undefined): string[] {
  if (!profile) return []
  const parts: string[] = []
  if (profile.numCtx !== undefined) parts.push(`ctx ${Math.round(profile.numCtx / 1024)}K`)
  if (profile.numGpu !== undefined) parts.push(`${profile.numGpu} GPU layers`)
  if (profile.think !== undefined && profile.think !== 'default') {
    parts.push(`reasoning ${profile.think}`)
  }
  if (profile.numPredict !== undefined) parts.push(`cap ${profile.numPredict}`)
  if (profile.temperature === 'model') parts.push('model temperature')
  else if (profile.temperature !== undefined) parts.push(`temp ${profile.temperature}`)
  if (profile.keepAlive !== undefined) parts.push(`keep ${profile.keepAlive}`)
  const surfaces = Object.keys(profile.surfaces ?? {})
  if (surfaces.length > 0) parts.push(`${surfaces.join(' and ')} overrides`)
  // A hand-edited knob the editor does not show still counts as a profile.
  if (parts.length === 0 && Object.keys(profile).length > 0) parts.push('custom')
  return parts
}
