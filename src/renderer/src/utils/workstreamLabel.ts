import type { WorkstreamNumberingModel } from '@shared/kanban'
import {
  DEFAULT_WORKSTREAM_FALLBACK_PREFIX,
  computeNextWorkstreamOrdinal,
  generateWorkstreamTag,
  toBijectiveBase26
} from '@shared/workstreamConfig'
import { notifyError } from '@renderer/utils/notifyError'

/** Human name for a workstream palette token ("sky" → "Sky"). Empty tokens read as "No color". */
export function workstreamColorName(token: string | undefined): string {
  const t = token?.trim()
  if (!t) return 'No color'
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/**
 * English plural for a workstream type noun.
 * Story → Stories, Phase → Phases, Box → Boxes, Bus → Buses.
 * A trailing y becomes "ies" only after a consonant, so Key stays Keys.
 */
export function pluralizeTypeName(name: string): string {
  const word = name.trim() || 'Workstream'
  if (/(?:ch|sh|s|x)$/i.test(word)) return `${word}es`
  if (/y$/i.test(word) && !/[aeiou]y$/i.test(word)) return `${word.slice(0, -1)}ies`
  return `${word}s`
}

/** Numbering-model options whose examples use the configured tag prefix. */
export function numberingModelItems(
  prefix: string
): { label: string; value: WorkstreamNumberingModel }[] {
  const p = prefix.trim() || DEFAULT_WORKSTREAM_FALLBACK_PREFIX
  return [
    { label: `Alpha (${p}A, ${p}B, ${p}C)`, value: 'alpha' },
    { label: `Integer (${p}1, ${p}2, ${p}3)`, value: 'integer' },
    { label: `Decimal (${p}1, ${p}2.4)`, value: 'decimal' }
  ]
}

/** Bijective base-26 (1 → A, 26 → Z, 27 → AA), matching WorkstreamService. */
export const bijectiveBase26 = toBijectiveBase26

/**
 * Preview of the next auto-generated monotonic tag. Decimal previews the next
 * integer major. Matches WorkstreamService's high-water-mark allocation.
 */
export function previewNextWorkstreamTag(
  typeInitial: string,
  numberingModel: WorkstreamNumberingModel,
  existingTags: readonly string[] = [],
  persistedNextOrdinal?: number
): string {
  const prefix = typeInitial.trim() || DEFAULT_WORKSTREAM_FALLBACK_PREFIX
  const ordinal = computeNextWorkstreamOrdinal(
    existingTags,
    { typeInitial: prefix, numberingModel },
    persistedNextOrdinal
  )
  return generateWorkstreamTag(ordinal, { typeInitial: prefix, numberingModel })
}

/** User-action failure: what failed, the caught reason, and what to do next. */
export function reportWorkstreamError(title: string, error: unknown, next: string): void {
  const why = error instanceof Error ? error.message : String(error)
  notifyError({
    title,
    error,
    description: why ? `${why} ${next}` : next
  })
}
