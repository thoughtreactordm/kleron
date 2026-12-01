import type { WorkstreamConfig, WorkstreamNumberingModel } from './kanban'

/** Allowed workstream tag numbering models. */
export const VALID_WORKSTREAM_NUMBERING_MODELS: ReadonlySet<WorkstreamNumberingModel> = new Set([
  'alpha',
  'integer',
  'decimal'
])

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
