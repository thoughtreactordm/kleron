// OllamaCatalogService - joins the catalog, the installed models, the ledger and this machine.
import type { CatalogEntry, CatalogFigure, CatalogList, CatalogRow } from '@shared/catalog/types'
import type { ExpiryCheck } from '@shared/catalog/expiry'
import { modelKey } from '@shared/catalog/modelName'
import {
  activeShare,
  asMeasured,
  contextLabel,
  listedSpeed,
  scoreEntry
} from '@shared/catalog/score'
import type { HwfitMachine, HwfitProbeFacts } from '@shared/ollamaHwfit'
import { serializeError } from '@shared/diagnostics'
import { recordDiagnostic } from '../diagnostics/record'
import { ollamaCatalogStore, type Calibration } from './OllamaCatalogStore'
import { manualVramMiB, ollamaHwfitService } from './OllamaHwfitService'
import { ollamaLedger, type DaemonModel } from './OllamaLedgerService'
import { trustStateOf } from './ollamaPolicy'
import { currentDisk, diskLimitsApply } from './ollamaPullGate'
import { assertOllamaEnabled, ollamaService, type OllamaModelProbe } from './OllamaService'

const CONTEXTS = [8192, 32768, 131072]
const TIER_ORDER = [
  'official-library',
  'verified-publisher',
  'curated-community',
  'untrusted-community'
]
const BAND_ORDER = ['perfect', 'good', 'marginal', 'split', 'unknown', 'too-big']

/** Speeds measured here win while they are in date; an expired one is better than none. */
function knownSpeed(
  key: string,
  digest: string | undefined,
  entry: CatalogEntry | undefined,
  calibration: Calibration,
  check: ExpiryCheck
): Pick<CatalogRow, 'measuredTps' | 'expiredTps'> {
  const local = calibration.speeds[key]
  const figures: CatalogFigure[] = []
  if (local && local.digest !== undefined && local.digest === digest) {
    const basis = `Median of ${local.runs} runs on this machine at ${contextLabel(local.ctx)} context.`
    const figure = { value: local.tps, source: 'measured' as const, basis, on: 'this machine' }
    figures.push(asMeasured(figure, local, check))
  }
  const listed = listedSpeed(entry?.measured ?? [], check)
  if (listed) figures.push(listed)
  const measuredTps = figures.find((f) => f.source === 'measured')
  if (measuredTps) return { measuredTps }
  return figures[0] ? { expiredTps: figures[0] } : {}
}

function buildRow(input: {
  entry?: CatalogEntry
  model?: DaemonModel
  probe?: OllamaModelProbe
  daemonUp: boolean
  machine: HwfitMachine
  calibration: Calibration
  check: ExpiryCheck
}): CatalogRow {
  const { entry, model, probe, machine, calibration } = input
  const id = model?.name ?? (entry as CatalogEntry).id
  const ledger = ollamaLedger.get(id)
  const digest = model?.digest ?? entry?.digest
  const sizeBytes = model?.size ?? entry?.sizeBytes
  const contextLength = probe?.contextLength ?? entry?.contextLength
  const facts: HwfitProbeFacts | undefined = probe
  const contexts = CONTEXTS.filter((ctx) => !contextLength || ctx <= contextLength)
  const manualVram = manualVramMiB() > 0
  return {
    id,
    tier: ledger?.tier ?? entry?.tier ?? 'untrusted-community',
    inCatalog: entry !== undefined,
    installed: input.daemonUp ? model !== undefined : 'unknown',
    managed: ollamaLedger.isManaged(id),
    trust: trustStateOf(id),
    ...(digest !== undefined && { digest }),
    ...(sizeBytes !== undefined && { sizeBytes }),
    ...(entry && { quant: entry.quant, sourceUrl: entry.sourceUrl }),
    ...(contextLength !== undefined && { contextLength }),
    capabilities: probe
      ? { vision: probe.vision, tools: probe.tools, thinking: probe.thinking }
      : entry?.capabilities,
    scores:
      sizeBytes === undefined
        ? []
        : contexts.map((numCtx) =>
            scoreEntry({ ...activeShare(entry), sizeBytes }, machine, {
              numCtx,
              facts,
              calibration: calibration.factor,
              manualVram
            })
          ),
    ...knownSpeed(modelKey(id), digest, entry, calibration, input.check),
    ...(ledger && { ledger })
  }
}

function compareRows(a: CatalogRow, b: CatalogRow): number {
  const band = (r: CatalogRow): number => BAND_ORDER.indexOf(r.scores[0]?.band ?? 'unknown')
  return (
    TIER_ORDER.indexOf(a.tier) - TIER_ORDER.indexOf(b.tier) ||
    band(a) - band(b) ||
    (a.sizeBytes ?? 0) - (b.sizeBytes ?? 0) ||
    a.id.localeCompare(b.id)
  )
}

interface CatalogBuild {
  list: CatalogList
  daemonUp: boolean
}

const CATALOG_CACHE_TTL_MS = 60_000
let catalogCache: { at: number; value: CatalogList } | null = null
let catalogInflight: { generation: number; build: Promise<CatalogBuild> } | null = null
let catalogGeneration = 0

export function invalidateOllamaCatalogCache(): void {
  catalogCache = null
  catalogGeneration++
}

/** The catalog, cached for a minute while Ollama answers. Callers share a build unless something changed since it began. Never starts Ollama. */
export async function listCatalog(opts: { force?: boolean } = {}): Promise<CatalogList> {
  assertOllamaEnabled()
  if (opts.force) invalidateOllamaCatalogCache()
  if (catalogCache && Date.now() - catalogCache.at < CATALOG_CACHE_TTL_MS) return catalogCache.value
  if (catalogInflight?.generation === catalogGeneration) return (await catalogInflight.build).list
  const mine = { generation: catalogGeneration, build: buildCatalog() }
  catalogInflight = mine
  try {
    const { list, daemonUp } = await mine.build
    if (daemonUp && catalogGeneration === mine.generation) {
      catalogCache = { at: Date.now(), value: list }
    }
    return list
  } finally {
    if (catalogInflight === mine) catalogInflight = null
  }
}

async function buildCatalog(): Promise<CatalogBuild> {
  assertOllamaEnabled()
  const machine = await ollamaHwfitService.probeMachineForModels()
  const warnings = [...machine.warnings]
  let models: DaemonModel[] | null = null
  try {
    models = await ollamaService.listModels()
  } catch (err) {
    warnings.push("Ollama isn't answering, so this shows only Kleron's own list.")
    recordDiagnostic({
      level: 'warn',
      tag: 'ollama:catalog',
      msg: 'could not list models for the catalog',
      data: { error: serializeError(err) }
    })
  }
  const calibration = ollamaCatalogStore.calibration()
  const entries = new Map(ollamaCatalogStore.entries().map((e) => [modelKey(e.id), e]))
  const installed = models ?? []
  const deps = ollamaService.pullDeps()
  // Without a version, speeds expire by age alone, so a daemon that won't say costs nothing more.
  const engineVersion = models && (await deps.daemonVersion().catch(() => null))
  const check: ExpiryCheck = { now: Date.now(), engineVersion }
  const shared = { daemonUp: models !== null, machine, calibration, check }
  const rows = await Promise.all(
    installed.map(async (model) =>
      buildRow({
        ...shared,
        model,
        entry: entries.get(modelKey(model.name)),
        probe: await ollamaService.probeModel(model.name)
      })
    )
  )
  const present = new Set(installed.map((m) => modelKey(m.name)))
  const free = deps.freeBytes()
  const diskDeps = { ...deps, freeBytes: () => free }
  const diskApplies = diskLimitsApply(deps)
  for (const [key, entry] of entries) {
    if (present.has(key)) continue
    const disk = await currentDisk(diskDeps, installed, entry.sizeBytes, entry.id)
    rows.push({ ...buildRow({ ...shared, entry }), ...(diskApplies && { disk }) })
  }
  const list: CatalogList = {
    rows: rows.sort(compareRows),
    warnings,
    updatedAt: ollamaCatalogStore.updatedAt(),
    ...(machine.gpuName && { gpuName: machine.gpuName }),
    manualVram: manualVramMiB() > 0,
    ...(calibration.factor !== undefined && { calibrationFactor: calibration.factor }),
    disk: await currentDisk(diskDeps, installed),
    diskApplies,
    ...(machine.remote && { remote: true })
  }
  return { list, daemonUp: models !== null }
}
