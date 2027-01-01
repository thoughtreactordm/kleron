// ollamaCatalogText - the words and colours the catalog surfaces share.
import type { CatalogRow, FitBand } from '@shared/catalog/types'
import type { ModelTrustState } from '@shared/security/types'

type Color = 'success' | 'warning' | 'error' | 'neutral'

export const BAND_LABELS: Record<FitBand, string> = {
  perfect: 'Fits easily',
  good: 'Fits',
  marginal: 'Just fits',
  split: 'Partly on GPU',
  'too-big': 'Too big',
  unknown: 'Unknown fit'
}

export const BAND_COLORS: Record<FitBand, Color> = {
  perfect: 'success',
  good: 'success',
  marginal: 'warning',
  split: 'warning',
  'too-big': 'error',
  unknown: 'neutral'
}

export const BAND_RANK: Record<FitBand, number> = {
  perfect: 0,
  good: 1,
  marginal: 2,
  split: 3,
  unknown: 4,
  'too-big': 5
}

export const TRUST_LABELS: Record<ModelTrustState, string> = {
  external: 'Installed before',
  quarantined: 'Quarantined',
  'load-only': 'Chat only',
  tools: 'Chat and tools',
  blocked: 'Blocked',
  unreadable: 'Trust unknown'
}

const TIER_LABELS: Record<CatalogRow['tier'], string> = {
  'official-library': 'Ollama library',
  'verified-publisher': 'Known publisher',
  'curated-community': 'Community pick',
  'untrusted-community': 'Not reviewed'
}

export function bandOf(row: CatalogRow): FitBand {
  return row.scores[0]?.band ?? 'unknown'
}

export function badgesOf(row: CatalogRow): Array<{ label: string; color: Color }> {
  const badges: Array<{ label: string; color: Color }> = []
  if (row.inCatalog || row.ledger) badges.push({ label: TIER_LABELS[row.tier], color: 'neutral' })
  if (row.installed === true) badges.push({ label: 'Installed', color: 'neutral' })
  if (row.installed === 'unknown') badges.push({ label: 'Install state unknown', color: 'neutral' })
  if (row.ledger && row.trust !== 'tools') {
    badges.push({ label: TRUST_LABELS[row.trust], color: 'warning' })
  }
  return badges
}

/** Measured and estimated speeds are never merged. The row's details say where each comes from. */
export function speedOf(row: CatalogRow): { tps: number; kind: string } | undefined {
  if (row.measuredTps) return { tps: row.measuredTps.value, kind: 'measured' }
  const estimate = row.scores[0]?.estimatedTps
  if (estimate) return { tps: estimate.value, kind: 'estimated' }
  return row.expiredTps && { tps: row.expiredTps.value, kind: 'old measurement' }
}

export function formatCtx(n?: number): string {
  return n === undefined ? '' : `${Math.round(n / 1024)}K`
}
