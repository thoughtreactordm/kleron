import type { WorkstreamConfig, WorkstreamNumberingModel } from './kanban'

/** Allowed workstream tag numbering models. */
export const VALID_WORKSTREAM_NUMBERING_MODELS: ReadonlySet<WorkstreamNumberingModel> = new Set([
  'alpha',
  'integer',
  'decimal'
])

/** Fallback tag prefix when a space/project name yields no letters. */
export const DEFAULT_WORKSTREAM_FALLBACK_PREFIX = 'W'

/**
 * Bijective base-26 (spreadsheet-column) encoding of a 1-based ordinal:
 * 1→A, 26→Z, 27→AA, 28→AB.
 */
export function toBijectiveBase26(ordinal: number): string {
  let n = Math.max(1, Math.floor(ordinal))
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/**
 * Inverse of {@link toBijectiveBase26}: `'A'`→1, `'Z'`→26, `'AA'`→27, `'AB'`→28.
 * Returns null for anything outside `^[A-Z]+$`.
 */
export function fromBijectiveBase26(suffix: string): number | null {
  if (!/^[A-Z]+$/.test(suffix)) return null
  let total = 0
  for (let i = 0; i < suffix.length; i++) {
    total = total * 26 + (suffix.charCodeAt(i) - 64)
  }
  return Number.isSafeInteger(total) && total >= 1 ? total : null
}

/**
 * Parse a workstream tag's 1-based ordinal for a given prefix and numbering model.
 * - `alpha`: exact `typeInitial` + `^[A-Z]+$` (bijective base-26)
 * - `integer`: exact `typeInitial` + `^[1-9]\d*$`
 * - `decimal`: exact `typeInitial` + `^([1-9]\d*)(?:\.\d+)?$` (major integer part)
 * Returns null when the tag uses another prefix or does not match the model.
 */
export function parseWorkstreamTagOrdinal(
  tag: string,
  typeInitial: string,
  numberingModel: WorkstreamNumberingModel
): number | null {
  const prefix = typeInitial.trim()
  if (!prefix || !tag.startsWith(prefix)) return null
  const suffix = tag.slice(prefix.length)
  if (!suffix) return null
  if (numberingModel === 'alpha') {
    return fromBijectiveBase26(suffix)
  }
  if (numberingModel === 'integer') {
    if (!/^[1-9]\d*$/.test(suffix)) return null
    const n = Number(suffix)
    return Number.isSafeInteger(n) ? n : null
  }
  const match = /^([1-9]\d*)(?:\.\d+)?$/.exec(suffix)
  if (!match) return null
  const n = Number(match[1])
  return Number.isSafeInteger(n) ? n : null
}

/** Render a tag from a 1-based ordinal and config (`typeInitial` + `numberingModel`). */
export function generateWorkstreamTag(
  ordinal: number,
  config: Pick<WorkstreamConfig, 'typeInitial' | 'numberingModel'>
): string {
  const prefix = config.typeInitial.trim() || DEFAULT_WORKSTREAM_FALLBACK_PREFIX
  const suffix = config.numberingModel === 'alpha' ? toBijectiveBase26(ordinal) : String(ordinal)
  return `${prefix}${suffix}`
}

/**
 * Compute the next strictly monotonic 1-based ordinal across `tags` (active
 * workstreams + board card tags) and an optional persisted `nextOrdinal`
 * high-water mark. Never backfills deleted gaps.
 */
export function computeNextWorkstreamOrdinal(
  tags: Iterable<string>,
  config: Pick<WorkstreamConfig, 'typeInitial' | 'numberingModel'>,
  persistedNextOrdinal?: number
): number {
  let maxOrdinal =
    typeof persistedNextOrdinal === 'number' &&
    Number.isInteger(persistedNextOrdinal) &&
    persistedNextOrdinal >= 1
      ? persistedNextOrdinal - 1
      : 0

  for (const tag of tags) {
    const parsed = parseWorkstreamTagOrdinal(tag, config.typeInitial, config.numberingModel)
    if (parsed !== null && parsed > maxOrdinal) {
      maxOrdinal = parsed
    }
  }
  return maxOrdinal + 1
}

/** Tokenize a space/project/folder name into uppercase ASCII letter words. */
function tokenizeProjectName(name: string): string[] {
  const ascii = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  return ascii
    .split(/[^A-Za-z0-9]+/)
    .map((part) => part.replace(/[^A-Za-z]/g, '').toUpperCase())
    .filter(Boolean)
}

/** First letter + subsequent non-vowel letters (deduping consecutive repeats). */
function consonantStem(word: string, length: number): string {
  if (word.length <= length) return word
  let out = word[0]
  let prev = word[0]
  for (let i = 1; i < word.length && out.length < length; i++) {
    const ch = word[i]
    if ('AEIOUY'.includes(ch)) continue
    if (ch === prev) continue
    out += ch
    prev = ch
  }
  return out
}

/**
 * Suggest up to 4 clean uppercase workstream tag prefixes (2–4 letters when the
 * name has ≥2 letters) derived from a space, project, or folder name. The first
 * entry is always the primary default returned by {@link deriveWorkstreamPrefix}.
 */
export function suggestWorkstreamPrefixes(name: string | null | undefined): string[] {
  const words = tokenizeProjectName(name ?? '')
  if (words.length === 0) return [DEFAULT_WORKSTREAM_FALLBACK_PREFIX]

  const candidates: string[] = []
  const totalLetters = words.reduce((sum, w) => sum + w.length, 0)
  const minLen = totalLetters >= 2 ? 2 : 1
  const push = (raw: string): void => {
    const clean = raw.replace(/[^A-Z]/g, '').slice(0, 4)
    if (clean.length < minLen || candidates.includes(clean)) return
    candidates.push(clean)
  }

  if (words.length >= 2) {
    // Primary: initials of the first 2–4 words (`kleron-site` → KS, `my-web-app` → MWA).
    push(
      words
        .slice(0, 4)
        .map((w) => w[0])
        .join('')
    )
    if (words.length === 2) {
      if (words[0].length >= 2) push(words[0].slice(0, 2) + words[1][0])
      if (words[1].length >= 2) push(words[0][0] + words[1].slice(0, 2))
      if (words[0].length >= 2 && words[1].length >= 2) {
        push(words[0].slice(0, 2) + words[1].slice(0, 2))
      }
      const stem0 = consonantStem(words[0], 3)
      push(stem0.length >= 3 ? stem0 : words[0].slice(0, 3))
    } else if (words.length === 3) {
      push(words[0][0] + words[1][0])
      if (words[0].length >= 2) push(words[0].slice(0, 2) + words[1][0] + words[2][0])
      if (words[1].length >= 2) push(words[0][0] + words[1].slice(0, 2) + words[2][0])
    } else {
      push(
        words
          .slice(0, 3)
          .map((w) => w[0])
          .join('')
      )
      push(
        words
          .slice(0, 2)
          .map((w) => w[0])
          .join('')
      )
    }
  } else {
    const word = words[0]
    if (word.length <= 4) {
      push(word)
      if (word.length === 4) {
        push(word.slice(0, 3))
        push(word.slice(0, 2))
      } else if (word.length === 3) {
        push(word.slice(0, 2))
      }
    } else {
      const stem3 = consonantStem(word, 3)
      push(stem3.length >= 3 ? stem3 : word.slice(0, 3))
      push(word.slice(0, 3))
      push(word.slice(0, 2))
      const stem4 = consonantStem(word, 4)
      if (stem4.length === 4) push(stem4)
      push(word.slice(0, 4))
    }
  }

  return candidates.length > 0 ? candidates.slice(0, 4) : [DEFAULT_WORKSTREAM_FALLBACK_PREFIX]
}

/**
 * Derive a deterministic 2–4 uppercase letter workstream tag prefix from a space,
 * project, or folder name (e.g. `kleron` → `KLR`, `kleron-site` → `KS`,
 * `my-web-app` → `MWA`, `oscine` → `OSC`). Falls back to `'W'` when no letters
 * are present.
 */
export function deriveWorkstreamPrefix(name: string | null | undefined): string {
  return suggestWorkstreamPrefixes(name)[0] ?? DEFAULT_WORKSTREAM_FALLBACK_PREFIX
}

export type WorkstreamTextOverrideField = 'typeName' | 'typeInitial'

export interface WorkstreamTextOverrideResult {
  /** The normalized override value to store, or `undefined` to inherit from global. */
  value: string | undefined
  /** True when the input clears or matches global and should reset to inherited. */
  reset: boolean
  /** Inline validation error to surface through `UFormField` `error`, when invalid. */
  error?: string
}

/**
 * Normalize an untrusted partial project config object.
 *
 * - Empty or whitespace-only text fields (`typeName`, `typeInitial`) are dropped
 *   so they reset to the global value (spec-settings-overrides OV7).
 * - In `strict` mode (IPC writes), wrong-typed fields or unknown numbering models
 *   throw; in tolerant mode (disk reads), malformed fields are ignored.
 * - Returns `undefined` when no fields remain.
 */
export function normalizePartialWorkstreamConfig(
  raw: unknown,
  options: { strict?: boolean } = {}
): Partial<WorkstreamConfig> | undefined {
  const { strict = false } = options
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    if (strict) throw new Error('Invalid workstream config.')
    return undefined
  }
  const c = raw as Record<string, unknown>
  const out: Partial<WorkstreamConfig> = {}

  if (c.typeName !== undefined) {
    if (typeof c.typeName !== 'string') {
      if (strict) throw new Error('Invalid workstream config.')
    } else {
      const trimmed = c.typeName.trim()
      if (trimmed) out.typeName = trimmed
    }
  }

  if (c.typeInitial !== undefined) {
    if (typeof c.typeInitial !== 'string') {
      if (strict) throw new Error('Invalid workstream config.')
    } else {
      const trimmed = c.typeInitial.trim()
      if (trimmed) out.typeInitial = trimmed
    }
  }

  if (c.numberingModel !== undefined) {
    if (
      typeof c.numberingModel !== 'string' ||
      !VALID_WORKSTREAM_NUMBERING_MODELS.has(c.numberingModel as WorkstreamNumberingModel)
    ) {
      if (strict) throw new Error('Invalid workstream config.')
    } else {
      out.numberingModel = c.numberingModel as WorkstreamNumberingModel
    }
  }

  if (c.forceAssignment !== undefined) {
    if (typeof c.forceAssignment !== 'boolean') {
      if (strict) throw new Error('Invalid workstream config.')
    } else {
      out.forceAssignment = c.forceAssignment
    }
  }

  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * Drop any override field whose value equals the global setting
 * (spec-settings-overrides OV2 and v1 → v2 full-config migration).
 * Returns `undefined` when nothing differs from global.
 */
export function stripMatchingGlobalWorkstreamConfig(
  partial: Partial<WorkstreamConfig> | undefined,
  globalConfig: WorkstreamConfig
): Partial<WorkstreamConfig> | undefined {
  if (!partial) return undefined
  const out: Partial<WorkstreamConfig> = {}
  if (partial.typeName !== undefined && partial.typeName !== globalConfig.typeName.trim()) {
    out.typeName = partial.typeName
  }
  if (
    partial.typeInitial !== undefined &&
    partial.typeInitial !== globalConfig.typeInitial.trim()
  ) {
    out.typeInitial = partial.typeInitial
  }
  if (
    partial.numberingModel !== undefined &&
    partial.numberingModel !== globalConfig.numberingModel
  ) {
    out.numberingModel = partial.numberingModel
  }
  if (
    partial.forceAssignment !== undefined &&
    partial.forceAssignment !== globalConfig.forceAssignment
  ) {
    out.forceAssignment = partial.forceAssignment
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** True when at least one project override field is set. */
export function hasProjectWorkstreamOverride(
  config: Partial<WorkstreamConfig> | undefined
): boolean {
  return !!config && Object.keys(config).length > 0
}

/** Effective config: global defaults overlaid with any set project fields. */
export function mergeWorkstreamConfig(
  globalConfig: WorkstreamConfig,
  projectConfig: Partial<WorkstreamConfig> | undefined
): WorkstreamConfig {
  return {
    typeName: projectConfig?.typeName ?? globalConfig.typeName,
    typeInitial: projectConfig?.typeInitial ?? globalConfig.typeInitial,
    numberingModel: projectConfig?.numberingModel ?? globalConfig.numberingModel,
    forceAssignment: projectConfig?.forceAssignment ?? globalConfig.forceAssignment
  }
}

/**
 * Validate a per-project text override field (spec-settings-overrides OV2 & OV7).
 *
 * - `typeInitial`: trimmed on input; an empty initial resets; internal whitespace
 *   surfaces an error without saving.
 * - `typeName`: an empty string resets; whitespace-only text surfaces an error
 *   while editing and resets on commit/blur.
 * - A trimmed value equal to `globalValue` resets so it follows future global edits.
 */
export function validateWorkstreamTextOverride(
  field: WorkstreamTextOverrideField,
  raw: string,
  globalValue: string
): WorkstreamTextOverrideResult {
  const trimmed = raw.trim()
  const inherited = globalValue.trim()

  if (field === 'typeInitial') {
    if (trimmed === '') return { value: undefined, reset: true }
    if (/\s/.test(trimmed)) {
      return {
        value: undefined,
        reset: false,
        error: 'Tag initial cannot contain spaces.'
      }
    }
    if (trimmed === inherited) return { value: undefined, reset: true }
    return { value: trimmed, reset: false }
  }

  // typeName
  if (raw === '') return { value: undefined, reset: true }
  if (trimmed === '') {
    return {
      value: undefined,
      reset: true,
      error: 'Type name cannot be blank — clear it to use the global value.'
    }
  }
  if (trimmed === inherited) return { value: undefined, reset: true }
  return { value: trimmed, reset: false }
}
