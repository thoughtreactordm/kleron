import type { WorkstreamNumberingModel } from '@shared/kanban'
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
  const p = prefix.trim() || 'W'
  return [
    { label: `Alpha (${p}A, ${p}B, ${p}C)`, value: 'alpha' },
    { label: `Integer (${p}1, ${p}2, ${p}3)`, value: 'integer' },
    { label: `Decimal (${p}1, ${p}2.4)`, value: 'decimal' }
  ]
}

/** Bijective base-26 (1 → A, 26 → Z, 27 → AA), matching WorkstreamService. */
export function bijectiveBase26(ordinal: number): string {
  let n = Math.max(1, Math.floor(ordinal))
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/** Preview of the next auto tag. Decimal still previews the next integer major. */
export function previewNextWorkstreamTag(
  typeInitial: string,
  numberingModel: WorkstreamNumberingModel,
  existingCount: number
): string {
  const ordinal = existingCount + 1
  const suffix = numberingModel === 'alpha' ? bijectiveBase26(ordinal) : String(ordinal)
  return `${typeInitial.trim() || 'W'}${suffix}`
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
