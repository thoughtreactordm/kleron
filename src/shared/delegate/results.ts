/** One model+kind aggregate row for the delegation results table (Settings → Delegation). */
export interface DelegateResultsRow {
  model: string
  jobKind: string | null
  jobs: number
  finishedCleanly: number
  checksPassed: number
  checksRun: number
  /** Checked jobs that also finished cleanly in few calls (`computeFirstPass`). */
  firstPasses: number
  /** Jobs whose answer the output cap or context limit cut off. */
  lengthCapped: number
  medianDurationMs: number | null
  medianCalls: number | null
  medianInputTokens: number | null
  medianOutputTokens: number | null
}

/** Fewer checked jobs than this say too little for a rate. */
export const MIN_CHECKED_FOR_RATE = 5

export const NO_CHECKS_LABEL = 'No checks configured'

/** The kinds that write files, so the only ones checks run for. */
const CHECKED_KINDS: ReadonlySet<string | null> = new Set([
  'patch',
  'sweep',
  'greenfield',
  'rework'
])

/** A row with no rate because no project here has checks, going by `rows`, all that were recorded. */
export function lacksChecks(
  row: Pick<DelegateResultsRow, 'jobKind'>,
  rows: readonly Pick<DelegateResultsRow, 'checksRun'>[]
): boolean {
  return CHECKED_KINDS.has(row.jobKind) && rows.every((r) => r.checksRun === 0)
}
