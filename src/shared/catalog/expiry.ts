// catalog/expiry - when a measured speed is too old to show as a measurement.
// No imports: `scripts/check-catalog-expiry.mjs` loads this file with plain Node.

const DAY_MS = 86_400_000
const MAX_AGE_DAYS = 365
const MAX_RELEASES_BEHIND = 2

export interface ExpiryCheck {
  now: number
  /** The Ollama version in use, when it is known. */
  engineVersion?: string | null
}

/**
 * How many Ollama releases `measured` is behind `current`. Before 1.0 every minor version counts
 * as a release (0.33 to 0.35 is two); from 1.0 on only major versions do, and 0.x to 1.x is one.
 */
export function releasesBehind(measured: string, current: string): number | undefined {
  const from = parse(measured)
  const to = parse(current)
  if (!from || !to) return undefined
  const behind = from.major === 0 && to.major === 0 ? to.minor - from.minor : to.major - from.major
  return Math.max(0, behind)
}

function parse(version: string): { major: number; minor: number } | undefined {
  const match = /^v?(\d+)\.(\d+)\.\d+/.exec(version.trim())
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : undefined
}

export function daysUntilExpiry(measuredAt: string, now: number): number {
  return Math.floor(MAX_AGE_DAYS - (now - Date.parse(measuredAt)) / DAY_MS)
}

/** Why a measurement is only an estimate, or undefined while it is in date. */
export function expiryReason(
  row: { measuredAt: string; engineVersion?: string },
  { now, engineVersion }: ExpiryCheck
): string | undefined {
  if (daysUntilExpiry(row.measuredAt, now) < 0) return 'It was measured over 12 months ago.'
  if (!row.engineVersion || !engineVersion) return undefined
  const behind = releasesBehind(row.engineVersion, engineVersion)
  return behind !== undefined && behind >= MAX_RELEASES_BEHIND
    ? `It was measured on Ollama ${row.engineVersion}, ${behind} releases before your ${engineVersion}.`
    : undefined
}
