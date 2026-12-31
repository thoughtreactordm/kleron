// catalog/types - shared shapes of the Ollama model catalog, trust ledger and evaluation cycle.
import type { HwfitTaskClass } from '../ollamaHwfit'
import type { TextRiskFlag } from '../security/inspectText'
import type { ModelTrustState, SecurityDecision } from '../security/types'

export type CatalogTier =
  'official-library' | 'verified-publisher' | 'curated-community' | 'untrusted-community'

export type MeasuredProvenance = 'measured_local' | 'measured_community' | 'anecdotal'

export interface CatalogMeasurement {
  hwLabel: string
  ctx: number
  tpsMedian: number
  tpsMin: number
  tpsMax: number
  nRuns: number
  measuredAt: string
  provenance: MeasuredProvenance
  engineVersion?: string
  os?: string
  /** The power limit a handheld ran at, such as "25W". */
  powerPreset?: string
  driver?: string
  kernel?: string
}

export interface CatalogEntry {
  id: string
  tier: CatalogTier
  /** Only an official model may lack one. What arrives then can't be verified, so it is reviewed. */
  digest?: string
  sizeBytes: number
  quant: string
  contextLength: number
  paramsB: number
  /** Mixture models only: the parameters that run for each token. */
  activeParamsB?: number
  capabilities: { vision: boolean; tools: boolean; thinking: boolean }
  sourceUrl: string
  measured: CatalogMeasurement[]
}

export interface CatalogFile {
  version: 1
  updatedAt: string
  entries: CatalogEntry[]
}

export interface BlockedModel {
  name?: string
  digest?: string
  reason: string
}

export type FigureSource = 'measured' | 'calibrated' | 'estimated'

export interface CatalogFigure {
  value: number
  source: FigureSource
  basis: string
  /** Where a measured figure comes from: this machine, or the catalog's hardware and run count. */
  on?: string
}

export type FitBand = 'perfect' | 'good' | 'marginal' | 'split' | 'too-big' | 'unknown'

export interface CatalogScore {
  numCtx: number
  band: FitBand
  memoryMiB: CatalogFigure
  poolMiB?: number
  estimatedTps?: CatalogFigure
}

export interface EvictionCandidate {
  model: string
  sizeBytes: number
}

export interface DiskVerdict {
  ok: boolean
  code?: 'OVER_BUDGET' | 'UNDER_RESERVE' | 'DISK_UNKNOWN'
  reason?: string
  managedBytes: number
  projectedBytes?: number
  budgetBytes?: number
  reserveBytes?: number
  freeBytes?: number
  /** On a refusal: how much has to go before it fits. */
  shortfallBytes?: number
  /** The most a pull of unknown size may download before it is stopped. */
  maxBytes?: number
  evictable: EvictionCandidate[]
}

export type LedgerTrust = 'quarantined' | 'load-only' | 'tools'

export interface LedgerEntry {
  model: string
  trust: LedgerTrust
  tier: CatalogTier
  digest?: string
  sizeBytes?: number
  /** Of the text Kleron read for this version; absent when it read none. */
  templateHash?: string
  flags: TextRiskFlag[]
  notes: string[]
  pulledAt: string
  reviewedAt?: string
  /** Kleron didn't pull it, so it is never counted or offered for removal. */
  external?: true
}

export interface CatalogRow {
  id: string
  tier: CatalogTier
  inCatalog: boolean
  installed: boolean | 'unknown'
  managed: boolean
  trust: ModelTrustState
  digest?: string
  sizeBytes?: number
  quant?: string
  contextLength?: number
  capabilities?: { vision?: boolean; tools?: boolean; thinking?: boolean }
  sourceUrl?: string
  scores: CatalogScore[]
  measuredTps?: CatalogFigure
  /** A measurement that has expired, so it only counts as an estimate. */
  expiredTps?: CatalogFigure
  disk?: DiskVerdict
  ledger?: LedgerEntry
}

export interface CatalogList {
  rows: CatalogRow[]
  warnings: string[]
  updatedAt: string
  gpuName?: string
  manualVram: boolean
  calibrationFactor?: number
  disk: DiskVerdict
  diskApplies: boolean
  /** Ollama runs on another machine, whose free space Kleron can't see. */
  remote?: boolean
}

export interface PullPreview {
  name: string
  tier: CatalogTier
  installed: boolean
  managed: boolean
  expectedBytes?: number
  expectedDigest?: string
  daemonVersion?: string
  decision: SecurityDecision
  disk: DiskVerdict
  diskApplies: boolean
  /** Only when the Ollama version is the sole objection. Good for one download, for a few minutes. */
  overrideToken?: string
}

export type EvalPhase =
  | 'pulling'
  | 'quarantined'
  | 'evaluating'
  | 'scored'
  | 'winners-retained'
  | 'losers-evict-proposed'
  | 'evicted'
  | 'kept'
  | 'aborted'

export interface EvalProgress {
  runId: string
  phase: EvalPhase
  model?: string
  done: number
  total: number
  /** How much of a download has arrived, from 0 to 1. */
  fraction?: number
}

/** What the user picked. A preview plans it and a run does it. */
export interface EvalChoices {
  candidates: string[]
  /** Models that may be deleted, should they lose. */
  agreedEvictions: string[]
  /** Models that may be downloaded. */
  agreedPulls?: string[]
}

export type EvalStep =
  | { kind: 'pull'; model: string; sizeBytes: number }
  | { kind: 'evaluate'; model: string; sizeBytes: number }
  /** Free at least `freeBytes` before the next download, from whichever of `from` have lost. */
  | { kind: 'evict-interleave'; from: string[]; freeBytes: number }

export interface EvalBlocked {
  model: string
  code: 'SIZE_UNKNOWN' | 'PULL_REFUSED' | NonNullable<DiskVerdict['code']>
  reason: string
  /** How much more room it needs than the plan can make. */
  shortfallBytes?: number
}

export interface EvalPlan {
  run: Array<{ model: string; sizeBytes: number }>
  skipped: Array<{ model: string; reason: string }>
  steps: EvalStep[]
  /** Set when a download can't be done within the limits. Such a plan is never run. */
  blocked?: EvalBlocked
  downloadBytes: number
  /** The most that models Kleron pulled take up at any step, and what the budget allows. */
  peakBytes: number
  budgetBytes?: number
}

export interface EvalScore {
  model: string
  taskClass: HwfitTaskClass
  medianTps?: number
  passed: number
  runs: number
  sizeBytes: number
  flagged: boolean
}

export interface EvalResult {
  runId: string
  scores: EvalScore[]
  winners: Partial<Record<HwfitTaskClass, string>>
  proposedEvictions: EvictionCandidate[]
  evicted: string[]
  skipped: Array<{ model: string; reason: string }>
  aborted: boolean
}
