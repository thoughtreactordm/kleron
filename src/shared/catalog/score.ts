// catalog/score - memory, fit band and speed estimate for one catalog entry on one machine.
import {
  estimateKvMiB,
  exceedsMemory,
  gpuBudgetMiB,
  isIntegratedGpu,
  mibOfBytes,
  plainGpuName
} from '../ollamaHwfit'
import type { HwfitMachine, HwfitProbeFacts } from '../ollamaHwfit'
import { expiryReason, type ExpiryCheck } from './expiry'
import type {
  CatalogEntry,
  CatalogFigure,
  CatalogMeasurement,
  CatalogScore,
  FitBand
} from './types'

/** Share of the GPU's published memory bandwidth that generation reaches in practice. */
const ROOFLINE_EFFICIENCY = 0.55

/** What a mixture model reads for every token beyond its active experts, as a share of its size. */
const MOE_OVERHEAD_SHARE = 0.08

/**
 * Published memory bandwidth in GB/s. Where one name covers several versions, the slowest one.
 * A laptop card missing here had no figure that two sources agreed on.
 */
const GPU_BANDWIDTH_GBPS: Record<string, number> = {
  'rtx 5090': 1792,
  'rtx 5080': 960,
  'rtx 5070 ti': 896,
  'rtx 5070': 672,
  'rtx 4090': 1008,
  'rtx 4080 super': 736,
  'rtx 4080': 717,
  'rtx 4070 ti super': 672,
  'rtx 4070': 504,
  'rtx 3090': 936,
  'rtx 3080': 760,
  'rtx 5090 laptop': 896,
  'rtx 5080 laptop': 896,
  'rtx 5070 ti laptop': 672,
  'rtx 5060 laptop': 384,
  'rtx 5050 laptop': 384,
  'rtx 4090 laptop': 576,
  'rtx 4080 laptop': 432,
  'rtx 4070 laptop': 256,
  'rtx 4060 laptop': 256,
  'rtx 4050 laptop': 192,
  m1: 68.25,
  'm1 pro': 204.8,
  'm1 max': 409.6,
  'm1 ultra': 819.2,
  m2: 102.4,
  'm2 pro': 204.8,
  'm2 max': 409.6,
  'm2 ultra': 819.2,
  m3: 102.4,
  'm3 pro': 153.6,
  'm3 max': 307.2,
  'm3 ultra': 819.2,
  m4: 120,
  'm4 pro': 273,
  'm4 max': 409.6,
  'rx 9070 xt': 640,
  'rx 9070': 640,
  'rx 9070 gre': 432,
  'rx 9060 xt': 320,
  'rx 9060': 288,
  'rx 7900 xtx': 960,
  'rx 7900 xt': 800,
  'rx 7900 gre': 576,
  'rx 7800 xt': 624,
  'rx 7700 xt': 432,
  'rx 7600 xt': 288,
  'rx 7600': 288,
  '8060s': 256,
  '8050s': 256,
  '890m': 128,
  '880m': 128,
  '780m': 120,
  '760m': 120,
  'arc b580': 456,
  'arc b570': 380,
  'arc a770': 512,
  'arc a750': 512,
  'arc a580': 512,
  'arc a380': 186
}

export function gpuBandwidthGBps(gpuName?: string): number | undefined {
  if (!gpuName) return undefined
  const key = plainGpuName(gpuName)
    .toLowerCase()
    .replace(/^(?:nvidia|amd|intel|apple)\s+/, '')
    .replace(/^(?:geforce|radeon)\s+/, '')
    .replace(/\s+(?:gpu|graphics)$/, '')
  return GPU_BANDWIDTH_GBPS[key]
}

/** Layers on several cards are read one after the other, so the slowest card is the safe guess. */
function machineBandwidthGBps(machine: HwfitMachine): number | undefined {
  const names = machine.gpus?.map((g) => g.name) ?? [machine.gpuName]
  const known = names.flatMap((name) => gpuBandwidthGBps(name) ?? [])
  return known.length > 0 && known.length === names.length ? Math.min(...known) : undefined
}

export function fitBand(
  memoryMiB: number,
  weightsMiB: number,
  poolMiB: number | undefined,
  ramMiB: number | undefined,
  unified = false
): FitBand {
  if (poolMiB === undefined) return 'unknown'
  const ratio = poolMiB > 0 ? memoryMiB / poolMiB : Infinity
  if (ratio <= 0.6) return 'perfect'
  if (ratio <= 0.85) return 'good'
  if (ratio <= 0.98) return 'marginal'
  return exceedsMemory(weightsMiB, poolMiB, ramMiB, unified) ? 'too-big' : 'split'
}

type ActiveShare = Partial<Pick<CatalogEntry, 'paramsB' | 'activeParamsB'>>
type ScoredEntry = Pick<CatalogEntry, 'sizeBytes'> & ActiveShare

export function activeShare(entry?: CatalogEntry): ActiveShare {
  return entry ? { paramsB: entry.paramsB, activeParamsB: entry.activeParamsB } : {}
}

export function scoreEntry(
  entry: ScoredEntry,
  machine: HwfitMachine,
  opts: { numCtx: number; facts?: HwfitProbeFacts; calibration?: number; manualVram?: boolean }
): CatalogScore {
  const weightsMiB = mibOfBytes(entry.sizeBytes)
  const kvMiB = opts.facts ? estimateKvMiB(opts.facts, opts.numCtx, machine.kvQuant) : undefined
  const memoryMiB = Math.round(weightsMiB + (kvMiB ?? 0))
  const poolMiB = gpuBudgetMiB(machine)
  const unified = machine.memoryArchitecture === 'unified'
  const band = fitBand(memoryMiB, weightsMiB, poolMiB, machine.ramTotalMiB, unified)
  const estimatedTps = estimateTps(entry, machine, band, opts.calibration)
  return {
    numCtx: opts.numCtx,
    band,
    memoryMiB: {
      value: memoryMiB,
      source: 'estimated',
      basis:
        (kvMiB === undefined
          ? 'Download size only. Context memory is unknown and not included.'
          : 'Download size plus context memory.') +
        (opts.manualVram ? ' Uses the GPU memory set by hand.' : '')
    },
    ...(poolMiB !== undefined && { poolMiB }),
    ...(estimatedTps && { estimatedTps })
  }
}

/** The share of a model read for one token: all of it, or a mixture's active experts and overhead. */
function streamedShare({ paramsB, activeParamsB }: ScoredEntry): number {
  if (!paramsB || !activeParamsB || activeParamsB >= paramsB) return 1
  return Math.min(1, activeParamsB / paramsB + MOE_OVERHEAD_SHARE)
}

/** Only for a known card and a model that sits fully on it. Anything else has no estimate. */
function estimateTps(
  entry: ScoredEntry,
  machine: HwfitMachine,
  band: FitBand,
  calibration?: number
): CatalogFigure | undefined {
  const bandwidth = machineBandwidthGBps(machine)
  const onGpu = band === 'perfect' || band === 'good' || band === 'marginal'
  if (!bandwidth || !onGpu || !(entry.sizeBytes > 0)) return undefined
  const share = streamedShare(entry)
  const base = ((bandwidth * 1e9) / (entry.sizeBytes * share)) * ROOFLINE_EFFICIENCY
  const value = Math.round(base * (calibration ?? 1) * 10) / 10
  if (calibration !== undefined) {
    return { value, source: 'calibrated', basis: 'Estimate adjusted by runs on this machine.' }
  }
  const gpuName = machine.gpuName ?? ''
  const basis = [
    "From the GPU's published memory bandwidth.",
    share < 1 && 'It counts only the part of the model that runs for each token.',
    (/laptop/i.test(gpuName) || isIntegratedGpu(gpuName)) &&
      'Laptop and integrated GPUs vary with power and cooling, so yours may be slower.'
  ]
  return { value, source: 'estimated', basis: basis.filter(Boolean).join(' ') }
}

export function contextLabel(ctx: number): string {
  return `${Math.round(ctx / 1024)}K`
}

/** The speed the catalog lists: its first row still in date, or an expired one as an estimate. */
export function listedSpeed(
  rows: CatalogMeasurement[],
  check: ExpiryCheck
): CatalogFigure | undefined {
  const row = rows.find((r) => expiryReason(r, check) === undefined) ?? rows[0]
  if (!row) return undefined
  const few = row.provenance === 'anecdotal' ? ' Too few runs to rely on.' : ''
  return asMeasured(
    {
      value: row.tpsMedian,
      source: 'measured',
      basis: `Median of ${row.nRuns} runs on ${row.hwLabel} at ${contextLabel(row.ctx)} context.${few}`,
      on: `${row.hwLabel}, ${row.nRuns} runs`
    },
    row,
    check
  )
}

/** `figure` as it is, or as an estimate that says why once its measurement has expired. */
export function asMeasured(
  figure: CatalogFigure,
  row: { measuredAt: string; engineVersion?: string },
  check: ExpiryCheck
): CatalogFigure {
  const reason = expiryReason(row, check)
  return reason ? { ...figure, source: 'estimated', basis: `${figure.basis} ${reason}` } : figure
}
