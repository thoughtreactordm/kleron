// delegate/modelIds.ts — the delegate ids a brand can run, and how they are
// shown to the orchestrator: the `kleron_delegate` tool description's MODEL
// IDS line and the `unavailable` error on a miss share one list formatter, so
// an id reads the same in both places and can be copied straight back into a
// `model` argument. Pure — `delegate/roster.ts` (electron-bound) produces the
// lists; this module only shapes them. See [[delegator-design]].

import { DelegateIdError, parseDelegateId, type DelegateBrand } from './delegateId'

/** A delegate id a brand can run, with the catalog's label when it has one. */
export interface DelegateModelId {
  /** Brand-qualified, exactly as `kleron_delegate` accepts it. */
  id: string
  label?: string
}

/** Whether a well-formed delegate id can run right now, with alternatives on a miss. */
export interface DelegateIdAvailability {
  ok: boolean
  /** Why it can't run, when `ok` is false. */
  reason?: string
  /**
   * What the brand can run instead, when a list exists (Ollama's installed
   * models, a loaded catalog). Absent for the CLI brands, whose CLI validates
   * the model itself.
   */
  available?: DelegateModelId[]
}

/** How a brand's `KnownDelegateIds` list was obtained. */
export type DelegateIdSource =
  /** The brand's live catalog as last loaded (installed models, the IDE's model list). */
  | 'catalog'
  /** A curated subset Kleron ships, because the full catalog is too large to advertise. */
  | 'featured'
  /** The CLI's own aliases; it validates the model itself. */
  | 'aliases'
  /** Known CLI model ids from Kleron's catalog; the CLI validates the model itself. */
  | 'known'
  /** No list exists: the CLI accepts whatever model ids it supports. */
  | 'none'

export interface KnownDelegateIds {
  brand: DelegateBrand
  source: DelegateIdSource
  /** Empty with `source: 'none'`, or when a catalog brand has not loaded yet. */
  ids: DelegateModelId[]
}

/** Ids past which a list is cut (the keyed HTTP catalogs run to hundreds). */
export const MAX_LISTED_IDS = 40

/** `id (label), id, …, and N more` — one shape for the description and the error. */
export function formatIdList(ids: DelegateModelId[], max = MAX_LISTED_IDS): string {
  const shown = ids.slice(0, max).map((m) => (m.label ? `${m.id} (${m.label})` : m.id))
  const more = ids.length - shown.length
  return shown.join(', ') + (more > 0 ? `, and ${more} more` : '')
}

/** The `unavailable` error for a miss: the reason, then the brand's runnable ids. */
export function unavailableError(id: string, check: DelegateIdAvailability): DelegateIdError {
  const { brand } = parseDelegateId(id)
  let message = `Delegate "${id}" is not available: ${check.reason ?? 'the brand cannot run it'}.`
  if (check.available && check.available.length > 0) {
    message += ` Pass one of these exact ids instead — ${brand} can run: ${formatIdList(check.available)}.`
  }
  return new DelegateIdError('unavailable', message)
}

/**
 * The MODEL IDS line appended to the `kleron_delegate` description: what this
 * install can run right now, per brand, so an orchestrator copies a real id
 * instead of guessing one, and a newly listed model shows up as soon as its
 * catalog has loaded. A brand with no list says so.
 */
export function describeDelegateIds(known: KnownDelegateIds[]): string {
  const lines = known.map((k) => {
    if (k.source === 'none') return `${k.brand}: any model id its CLI accepts`
    if (k.ids.length === 0) return `${k.brand}: catalog not loaded yet`
    const note =
      k.source === 'featured'
        ? ' (featured; the full catalog has many more)'
        : k.source === 'aliases'
          ? ' (CLI aliases; a full model id works too)'
          : k.source === 'known'
            ? ' (known CLI models; other ids its CLI accepts work too)'
            : ''
    return `${k.brand}${note}: ${formatIdList(k.ids)}`
  })
  return (
    ' MODEL IDS: `model` must be an exact brand-qualified id Kleron can run. Right now: ' +
    (lines.length > 0 ? lines.join('; ') : 'no delegate brand is set up on this machine') +
    '. Never guess or abbreviate an id — an unknown one fails the call immediately and the ' +
    'error lists the ids that brand can run, so retry with one of those.'
  )
}
