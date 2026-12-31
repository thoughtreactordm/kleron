// ollamaHwfit - pure fit/scoring and A/B record types; main gathers facts, shared decides.
import { OLLAMA_CTX_STEPS } from './ollamaRuntime'

export interface HwfitGpu {
  name: string
  vramTotalMiB: number
  vramFreeMiB?: number
}

export type KvQuant = 'f16' | 'q8_0' | 'q4_0'

export interface HwfitMachine {
  gpuName?: string
  vramTotalMiB?: number
  vramFreeMiB?: number
  /** Unknown for a remote server. */
  ramTotalMiB?: number
  /** Unified: the GPU memory is a share of `ramTotalMiB`, not an addition to it. */
  memoryArchitecture?: 'discrete' | 'unified'
  gpus?: HwfitGpu[]
  /** Ollama runs on another machine, so nothing here was measured on this one. */
  remote?: boolean
  kvQuant?: KvQuant
  maxLoadedModels?: number
  os: string
  warnings: string[]
}

export type HwfitGpuFacts = Required<
  Pick<HwfitMachine, 'gpuName' | 'vramTotalMiB' | 'memoryArchitecture' | 'gpus'>
> &
  Pick<HwfitMachine, 'vramFreeMiB'>

export interface HwfitProbeFacts {
  contextLength?: number
  layerCount?: number
  kvLayers?: number
  swaLayers?: number
  swaWindow?: number
  swaHeadDim?: number
  kvHeads?: number
  headDim?: number
  vision?: boolean
  thinking?: boolean
  tools?: boolean
}

export interface HwfitModelFacts extends HwfitProbeFacts {
  name: string

  sizeBytes: number
  parameterCount?: number
}

export type HwfitPlacement = 'full-gpu' | 'split' | 'cpu' | 'overflow' | 'unknown'

export interface HwfitFit {
  model: string
  numCtx: number
  weightsMiB: number

  kvMiB?: number
  kvEstimated: boolean
  totalMiB: number
  placement: HwfitPlacement
  headroomMiB?: number
  warnings: string[]
}

export type HwfitTaskClass = 'chat' | 'codingAgent' | 'delegate'

export interface HwfitClassRecommendation {
  taskClass: HwfitTaskClass
  model?: string
  numCtx?: number
  reason: string

  excluded: Array<{ model: string; reason: string }>
}

export interface HwfitRecommendation {
  meta: { generatedAt: string; gpuName?: string; vramTotalMiB?: number; os: string }
  machine: HwfitMachine
  fits: HwfitFit[]
  recommendations: Record<HwfitTaskClass, HwfitClassRecommendation>
  coResidency: { feasible: boolean; combinedMiB?: number; freeMiB?: number; note: string }
  delegateKeepAlive: { value: '-1' | '5m'; reason: string }
  warnings: string[]
}

const MIB = 1024 * 1024

export const HWfit_DESKTOP_RESERVE_MIB = 1024

/** Vendor names without trademark signs, so "Radeon(TM) 780M" and "Radeon 780M" are one card. */
export function plainGpuName(name: string): string {
  return name
    .replace(/\((?:r|tm|c)\)|[®™©]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function isIntegratedGpu(name: string): boolean {
  const plain = plainGpuName(name).toLowerCase()
  if (/\bintel\b/.test(plain)) return !/\barc (?:pro )?[ab]\d{2,3}/.test(plain)
  return /\bradeon (?:graphics|vega|\d{3}m\b|\d{4}s\b)/.test(plain)
}

/** Ollama spreads a model's layers over every card, so their memory adds up. */
function combineGpus(gpus: HwfitGpu[]): HwfitGpuFacts | null {
  if (gpus.length === 0) return null
  const counts = new Map<string, number>()
  for (const { name } of gpus) counts.set(name, (counts.get(name) ?? 0) + 1)
  const free = gpus.flatMap((g) => (g.vramFreeMiB === undefined ? [] : [g.vramFreeMiB]))
  return {
    gpuName: [...counts].map(([name, n]) => (n > 1 ? `${n}x ${name}` : name)).join(' + '),
    vramTotalMiB: gpus.reduce((sum, g) => sum + g.vramTotalMiB, 0),
    ...(free.length === gpus.length && { vramFreeMiB: free.reduce((sum, n) => sum + n, 0) }),
    memoryArchitecture: 'discrete',
    gpus
  }
}

function unifiedGpu(name: string, vramTotalMiB: number): HwfitGpuFacts {
  return {
    gpuName: name,
    vramTotalMiB,
    memoryArchitecture: 'unified',
    gpus: [{ name, vramTotalMiB }]
  }
}

/** An integrated GPU counts only without a real card, with what it reserved or half the RAM, whichever is more. */
function combineAdapters(
  gpus: HwfitGpu[],
  ramTotalMiB: number,
  integrated: (gpu: HwfitGpu) => boolean = (gpu) => isIntegratedGpu(gpu.name)
): HwfitGpuFacts | null {
  const discrete = gpus.filter((g) => !integrated(g))
  if (discrete.length > 0 || gpus.length === 0) return combineGpus(discrete)
  const [first] = [...gpus].sort((a, b) => b.vramTotalMiB - a.vramTotalMiB)
  return unifiedGpu(first.name, Math.max(first.vramTotalMiB, Math.round(ramTotalMiB / 2)))
}

type Json = Record<string, unknown>

const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined // a probe tool that is missing or failed prints no JSON
  }
}

/** `used` is left out when the tool doesn't report it. */
function gpuFrom(name: string, totalMiB: number, usedMiB: number): HwfitGpu[] {
  if (!(totalMiB > 0)) return []
  const known = Number.isFinite(usedMiB) && usedMiB >= 0
  return [
    {
      name,
      vramTotalMiB: Math.round(totalMiB),
      ...(known && { vramFreeMiB: Math.max(0, Math.round(totalMiB - usedMiB)) })
    }
  ]
}

export function parseNvidiaSmiCsv(stdout: string): HwfitGpuFacts | null {
  const gpus = stdout.split(/\r?\n/).flatMap((line) => {
    const [name, total, used] = line.split(',').map((p) => p.trim())
    return used && Number.isFinite(Number(used)) ? gpuFrom(name, Number(total), Number(used)) : []
  })
  return combineGpus(gpus)
}

/** The share of memory macOS lets the GPU hold while no wired limit is set. */
const APPLE_GPU_SHARE = 0.75

/** From `hw.memsize`, `iogpu.wired_limit_mb` and `system_profiler SPDisplaysDataType -json`. */
export function parseAppleGpu(
  memsize: string,
  wiredLimitMb: string,
  displaysJson: string
): HwfitGpuFacts | null {
  const ramMiB = mibOfBytes(Number.parseInt(memsize, 10))
  if (!(ramMiB > 0)) return null
  const displays = parseJson(displaysJson)
  const list = isJson(displays) ? displays.SPDisplaysDataType : undefined
  const names = (Array.isArray(list) ? list : []).flatMap((d) =>
    isJson(d) && typeof d.sppci_model === 'string' ? [plainGpuName(d.sppci_model)] : []
  )
  const chip = names.find((n) => n.startsWith('Apple '))
  if (!chip && names.length > 0) return null
  const limit = Number.parseInt(wiredLimitMb, 10)
  return unifiedGpu(chip ?? 'Apple GPU', limit > 0 ? limit : Math.round(ramMiB * APPLE_GPU_SHARE))
}

/** Newer amd-smi versions wrap the list of cards in `gpu_data`. */
function amdSmiCards(text: string): Json[] {
  const parsed = parseJson(text)
  const list = isJson(parsed) ? parsed.gpu_data : parsed
  return Array.isArray(list) ? list.filter(isJson) : []
}

function amdSmiMiB(value: unknown): number {
  if (!isJson(value)) return Number.NaN
  return Number(value.value) * (value.unit === 'GB' ? 1024 : 1)
}

/** "Navi 31 [Radeon RX 7900 XTX]" names the chip first and the card in brackets. */
function amdCardName(name: unknown): string {
  if (typeof name !== 'string' || !name.trim() || name.trim() === 'N/A') return 'AMD GPU'
  return plainGpuName(/\[([^\]]+)\]/.exec(name)?.[1] ?? name)
}

/** From `amd-smi static --asic --json` and `amd-smi metric --mem-usage --json`. */
export function parseAmdSmiJson(
  staticJson: string,
  metricJson: string,
  ramTotalMiB: number
): HwfitGpuFacts | null {
  const names = new Map(
    amdSmiCards(staticJson).map((c) => [c.gpu, isJson(c.asic) ? c.asic.market_name : undefined])
  )
  const gpus = amdSmiCards(metricJson).flatMap((card) => {
    const usage = isJson(card.mem_usage) ? card.mem_usage : {}
    const name = amdCardName(names.get(card.gpu))
    return gpuFrom(name, amdSmiMiB(usage.total_vram), amdSmiMiB(usage.used_vram))
  })
  return combineAdapters(gpus, ramTotalMiB)
}

/** From `rocm-smi --showproductname --showmeminfo vram --json`, whose key case varies by version. */
export function parseRocmSmiJson(text: string, ramTotalMiB: number): HwfitGpuFacts | null {
  const parsed = parseJson(text)
  const gpus = Object.entries(isJson(parsed) ? parsed : {}).flatMap(([key, card]) => {
    if (!/^card\d+$/.test(key) || !isJson(card)) return []
    const fields = new Map(Object.entries(card).map(([k, v]) => [k.toLowerCase(), v]))
    const mib = (field: string): number => Number(fields.get(field) ?? Number.NaN) / MIB
    const name = amdCardName(fields.get('card series'))
    return gpuFrom(name, mib('vram total memory (b)'), mib('vram total used memory (b)'))
  })
  return combineAdapters(gpus, ramTotalMiB)
}

/** Below this, an unnamed card is an integrated GPU's carve-out: no real card for models is so small. */
const SMALLEST_CARD_MIB = 3072

/** From the amdgpu driver's `mem_info_vram_total` and `mem_info_vram_used`, in bytes. */
export function parseDrmVram(
  cards: Array<{ total: string; used: string }>,
  ramTotalMiB: number
): HwfitGpuFacts | null {
  const mib = (bytes: string): number => Number.parseInt(bytes, 10) / MIB
  const gpus = cards.flatMap(({ total, used }) => gpuFrom('AMD GPU', mib(total), mib(used)))
  return combineAdapters(gpus, ramTotalMiB, (gpu) => gpu.vramTotalMiB < SMALLEST_CARD_MIB)
}

/** From WINDOWS_GPU_SCRIPT. PowerShell may print a one-item list as a bare object. */
export function parseWindowsAdapters(text: string, ramTotalMiB: number): HwfitGpuFacts | null {
  const parsed = parseJson(text)
  const gpus = (Array.isArray(parsed) ? parsed : [parsed]).flatMap((adapter) =>
    isJson(adapter) && typeof adapter.name === 'string'
      ? gpuFrom(plainGpuName(adapter.name), Number(adapter.bytes) / MIB, Number.NaN)
      : []
  )
  return combineAdapters(gpus, ramTotalMiB)
}

export function mibOfBytes(bytes: number): number {
  return Math.round(bytes / MIB)
}

/** GPU memory models may use: what is free, less a reserve for the desktop. undefined: unknown. */
export function gpuBudgetMiB(machine: HwfitMachine): number | undefined {
  const free = machine.vramFreeMiB ?? machine.vramTotalMiB
  return free === undefined ? undefined : Math.max(0, free - HWfit_DESKTOP_RESERVE_MIB)
}

/** Keep the delegate model loaded only when that can't push the chat model off the GPU. */
export function adviseDelegateKeepAlive(
  feasible: boolean
): HwfitRecommendation['delegateKeepAlive'] {
  return feasible
    ? {
        value: '-1',
        reason: 'Apply on Delegate jobs keeps that model loaded, so jobs start at once.'
      }
    : {
        value: '5m',
        reason:
          'Apply on Delegate jobs unloads that model after 5 idle minutes, to leave room for chat.'
      }
}

const KV_BYTES: Record<KvQuant, number> = { f16: 2, q8_0: 1, q4_0: 0.5 }

/** Reads Ollama's own OLLAMA_KV_CACHE_TYPE. undefined: its default, f16. */
export function kvQuantOf(value: string | undefined): KvQuant | undefined {
  const type = value?.trim().toLowerCase()
  return type === 'q8_0' || type === 'q4_0' ? type : undefined
}

/** Reads Ollama's own OLLAMA_MAX_LOADED_MODELS. undefined: its default, as many as fit. */
export function maxLoadedModelsOf(value: string | undefined): number | undefined {
  const count = Number(value?.trim())
  return Number.isInteger(count) && count > 0 ? count : undefined
}

export function estimateKvMiB(
  facts: Pick<
    HwfitModelFacts,
    'layerCount' | 'kvLayers' | 'swaLayers' | 'swaWindow' | 'swaHeadDim' | 'kvHeads' | 'headDim'
  >,
  numCtx: number,
  kvQuant: KvQuant = 'f16'
): number | undefined {
  const { layerCount, kvLayers, swaLayers, swaWindow, swaHeadDim, kvHeads, headDim } = facts
  const fullLayers = kvLayers ?? layerCount
  if ((fullLayers === undefined && !swaLayers) || !kvHeads || !headDim || !(numCtx > 0)) {
    return undefined
  }
  const fullTokens = (fullLayers ?? 0) * kvHeads * headDim * numCtx
  const swaTokens =
    swaLayers && swaWindow
      ? swaLayers * kvHeads * (swaHeadDim ?? headDim) * Math.min(numCtx, swaWindow)
      : 0
  if (fullTokens + swaTokens <= 0) return undefined
  return (2 * (fullTokens + swaTokens) * KV_BYTES[kvQuant]) / MIB
}

/** Whether weights this big can't be loaded even with the CPU's help. Never so while unknown. */
export function exceedsMemory(
  weightsMiB: number,
  gpuMiB: number,
  ramTotalMiB: number | undefined,
  unified: boolean
): boolean {
  if (ramTotalMiB === undefined) return false
  return weightsMiB > (unified ? Math.max(gpuMiB, ramTotalMiB) : gpuMiB + ramTotalMiB)
}

function placementOf(
  machine: HwfitMachine,
  weightsMiB: number,
  totalMiB: number,
  kvKnown: boolean
): { placement: HwfitPlacement; headroomMiB?: number; warnings: string[] } {
  const warnings: string[] = []
  if (!kvKnown) warnings.push('KV size unknown — placement computed from weights only.')
  const free = machine.vramFreeMiB ?? machine.vramTotalMiB
  const budget = gpuBudgetMiB(machine)
  if (free === undefined || budget === undefined) return { placement: 'unknown', warnings }
  const headroomMiB = budget - totalMiB
  if (totalMiB <= budget) return { placement: 'full-gpu', headroomMiB, warnings }
  if (weightsMiB <= budget) return { placement: 'split', headroomMiB, warnings }
  if (
    exceedsMemory(weightsMiB, free, machine.ramTotalMiB, machine.memoryArchitecture === 'unified')
  )
    return { placement: 'overflow', headroomMiB, warnings }
  return { placement: 'cpu', headroomMiB, warnings }
}

export function computeHwfitFits(
  machine: HwfitMachine,
  models: HwfitModelFacts[],
  ctxSteps: readonly number[] = OLLAMA_CTX_STEPS
): HwfitFit[] {
  const fits: HwfitFit[] = []
  for (const model of models) {
    const weightsMiB = mibOfBytes(model.sizeBytes)
    const needsVisionWarning = model.vision === true
    for (const step of ctxSteps) {
      const numCtx = model.contextLength ? Math.min(step, model.contextLength) : step
      if (fits.some((f) => f.model === model.name && f.numCtx === numCtx)) continue
      const kvMiB = estimateKvMiB(model, numCtx, machine.kvQuant)
      const totalMiB = weightsMiB + (kvMiB ?? 0)
      const { placement, headroomMiB, warnings } = placementOf(
        machine,
        weightsMiB,
        totalMiB,
        kvMiB !== undefined
      )
      if (needsVisionWarning) {
        warnings.push(
          'Vision model: the projector stays resident even for text-only turns (measured 861 MiB on qwen4:35b-a3b-q4_K_M); size is included in weights.'
        )
      }
      fits.push({
        model: model.name,
        numCtx,
        weightsMiB: Math.round(weightsMiB),
        ...(kvMiB !== undefined && { kvMiB: Math.round(kvMiB) }),
        kvEstimated: kvMiB !== undefined,
        totalMiB: Math.round(totalMiB),
        placement,
        ...(headroomMiB !== undefined && { headroomMiB: Math.round(headroomMiB) }),
        warnings
      })
    }
  }
  return fits
}

function ctxLabel(numCtx: number): string {
  return `${Math.round(numCtx / 1024)}K`
}

function pickClassRecommendation(
  taskClass: HwfitTaskClass,
  fits: HwfitFit[],
  models: HwfitModelFacts[],
  opts: { minCtx: number; fullGpuOnly: boolean; score: (f: HwfitFit, m: HwfitModelFacts) => number }
): HwfitClassRecommendation {
  const byName = new Map(models.map((m) => [m.name, m]))
  const eligible = fits.filter(
    (f) =>
      f.numCtx >= opts.minCtx &&
      (opts.fullGpuOnly ? f.placement === 'full-gpu' : f.placement !== 'overflow')
  )
  const excluded = models
    .filter((m) => !eligible.some((f) => f.model === m.name))
    .map((m) => {
      const atMin = fits.filter((f) => f.model === m.name && f.numCtx >= opts.minCtx)
      const reason =
        atMin.length === 0
          ? `supports up to ${m.contextLength ? ctxLabel(m.contextLength) : 'an unknown'} context, needs ${ctxLabel(opts.minCtx)}`
          : atMin[0].placement === 'split'
            ? `only partly fits on the GPU at ${ctxLabel(opts.minCtx)} context`
            : `too big for the GPU at ${ctxLabel(opts.minCtx)} context`
      return { model: m.name, reason }
    })
  if (eligible.length === 0) {
    return {
      taskClass,
      reason: `No installed model fits entirely on the GPU with a ${ctxLabel(opts.minCtx)} context.`,
      excluded
    }
  }
  const best = [...eligible].sort(
    (a, b) =>
      opts.score(b, byName.get(b.model) as HwfitModelFacts) -
      opts.score(a, byName.get(a.model) as HwfitModelFacts)
  )[0]
  const facts = byName.get(best.model)
  return {
    taskClass,
    model: best.model,
    numCtx: best.numCtx,
    reason:
      taskClass === 'delegate'
        ? (facts && isCapableDelegate(facts)
            ? `The smallest model of about 4B parameters or more that fits with a ${ctxLabel(best.numCtx)} context.`
            : `The largest small model that fits with a ${ctxLabel(best.numCtx)} context. A model of about 4B parameters or more would make fewer mistakes, but none fits here.`) +
          ` It uses about ${(best.totalMiB / 1024).toFixed(1)} GB, and delegate jobs are short, so they need less room than chat.`
        : `Uses about ${(best.totalMiB / 1024).toFixed(1)} GB with a ${ctxLabel(best.numCtx)} context` +
          (facts?.tools ? ', can use tools' : '') +
          (facts?.thinking ? ', can reason step by step' : '') +
          '.',
    excluded
  }
}

/** Below this, models make too many mistakes in tool calls and edits. Lets in the 3.8B "4B" models. */
const CAPABLE_DELEGATE_PARAMS = 3.5e9

function isCapableDelegate(m: HwfitModelFacts): boolean {
  // Without a count: a 4-bit model takes about 0.6 bytes per parameter.
  return (m.parameterCount ?? m.sizeBytes / 0.6) >= CAPABLE_DELEGATE_PARAMS
}

/** The suggested room for a delegate's files. A smaller context cuts them off. */
const DELEGATE_NUM_CTX = 16384

/** Tools first, then a capable model over a small one; the smallest capable, else the largest small. */
function delegateScore(f: HwfitFit, m: HwfitModelFacts): number {
  const sizeGiB = f.totalMiB / 1024
  return (
    (f.numCtx <= DELEGATE_NUM_CTX ? 1_000_000 + f.numCtx : -f.numCtx) +
    (m.tools ? 500_000 : 0) +
    (isCapableDelegate(m) ? 100_000 - sizeGiB : sizeGiB)
  )
}

type HwfitChoice = Pick<HwfitClassRecommendation, 'model' | 'numCtx'>

/** Whether chat and delegate jobs can stay loaded side by side at the sizes given. */
export function adviseTogether(
  machine: HwfitMachine,
  fits: readonly HwfitFit[],
  chat: HwfitChoice,
  delegate: HwfitChoice
): Pick<HwfitRecommendation, 'coResidency' | 'delegateKeepAlive'> {
  const fitOf = (c: HwfitChoice): HwfitFit | undefined =>
    fits.find((f) => f.model === c.model && f.numCtx === c.numCtx)
  const chatFit = fitOf(chat)
  const delegateFit = fitOf(delegate)
  const sameModel = chat.model !== undefined && chat.model === delegate.model
  // Ollama holds one model at one context, so two sizes of it are never loaded together.
  const resized = sameModel && chat.numCtx !== delegate.numCtx
  const free = machine.vramFreeMiB ?? machine.vramTotalMiB
  const combined =
    chatFit && delegateFit
      ? sameModel
        ? Math.max(chatFit.totalMiB, delegateFit.totalMiB)
        : chatFit.totalMiB + delegateFit.totalMiB
      : undefined
  const oneAtATime = machine.maxLoadedModels === 1 && !sameModel
  const feasible =
    !oneAtATime &&
    !resized &&
    combined !== undefined &&
    free !== undefined &&
    combined <= free - HWfit_DESKTOP_RESERVE_MIB
  const coResidency =
    combined === undefined
      ? {
          feasible: false,
          note: 'Co-residency needs both a chat and a delegate recommendation; one is missing.'
        }
      : {
          feasible,
          combinedMiB: combined,
          ...(free !== undefined && { freeMiB: free }),
          note: oneAtATime
            ? 'OLLAMA_MAX_LOADED_MODELS is 1 here, so Ollama reloads a model each time you switch between chat and delegate jobs. Raise it, or use one model for both.'
            : resized
              ? 'Chat and delegate jobs use the same model at different sizes, so Ollama reloads it each time you switch between them.'
              : free === undefined
                ? "Kleron doesn't know the GPU memory, so it can't tell whether the chat and delegate models fit together."
                : feasible && sameModel
                  ? 'Chat and delegate jobs use the same model, so switching between them is instant.'
                  : feasible
                    ? 'The chat and delegate models fit on the GPU together, so switching between them is instant.'
                    : `The chat and delegate models don't fit on the GPU together, so Ollama reloads one each time you switch between them.`
        }
  return { coResidency, delegateKeepAlive: adviseDelegateKeepAlive(feasible) }
}

export function recommendHwfit(
  machine: HwfitMachine,
  models: HwfitModelFacts[],
  generatedAt = new Date().toISOString(),
  ctxSteps: readonly number[] = OLLAMA_CTX_STEPS
): HwfitRecommendation {
  const fits = computeHwfitFits(machine, models, ctxSteps)
  const warnings = [...machine.warnings]
  if (machine.vramTotalMiB === undefined && !machine.remote) {
    warnings.push('GPU memory unknown — estimates only; placements are unverified.')
  }
  if (models.length === 0) warnings.push('No Ollama models installed.')

  const unverified = machine.vramTotalMiB === undefined

  const sizeGiB = (m: HwfitModelFacts): number => m.sizeBytes / (1024 * 1024 * 1024)
  const recommendations: Record<HwfitTaskClass, HwfitClassRecommendation> = {
    chat: pickClassRecommendation('chat', fits, models, {
      minCtx: 16384,
      fullGpuOnly: !unverified,
      score: (f, m) => Math.min(f.numCtx, 65536) / 1024 + sizeGiB(m) * 8 + (m.tools ? 16 : 0)
    }),

    codingAgent: pickClassRecommendation('codingAgent', fits, models, {
      minCtx: 32768,
      fullGpuOnly: !unverified,
      score: (f, m) =>
        Math.min(f.numCtx, 65536) / 1024 +
        sizeGiB(m) * 8 +
        (m.thinking ? 32 : 0) +
        (m.tools ? 16 : 0)
    }),

    delegate: pickClassRecommendation('delegate', fits, models, {
      minCtx: 8192,
      fullGpuOnly: !unverified,
      score: delegateScore
    })
  }
  if (unverified) {
    for (const rec of Object.values(recommendations)) {
      if (rec.model) rec.reason += ' (unverified hardware — VRAM probe unavailable)'
    }
  }

  const { chat, delegate } = recommendations
  const shared = chat.model !== undefined && chat.model === delegate.model
  if (shared && chat.numCtx !== delegate.numCtx) {
    delegate.numCtx = chat.numCtx
    delegate.reason =
      'The same model as chat, at the same context, so Ollama has nothing to reload between them.'
  }

  const together = adviseTogether(machine, fits, chat, delegate)
  return {
    meta: {
      generatedAt,
      ...(machine.gpuName && { gpuName: machine.gpuName }),
      ...(machine.vramTotalMiB !== undefined && { vramTotalMiB: machine.vramTotalMiB }),
      os: machine.os
    },
    machine,
    fits,
    recommendations,
    ...together,
    warnings
  }
}

export const AB_MAX_CELLS = 12
export const AB_MAX_TASKS = 8
export const AB_DEFAULT_TIMEOUT_MS = 180_000
export const AB_DEFAULT_NUM_PREDICT = 4096
export const AB_OUTPUT_STORE_CHARS = 8192

export interface AbCellSpec {
  model: string
  numCtx?: number

  think?: 'off' | 'on' | 'default'
}

export interface AbTaskSpec {
  id: string
  prompt: string
  system?: string
  expectTool?: string
  expectText?: string
}

export type AbVerdict = 'pass' | 'fail' | 'empty' | 'capped' | 'error'

export interface AbResult {
  cellIndex: number

  label?: string
  taskId: string
  model: string
  numCtx?: number
  verdict: AbVerdict
  error?: string
  wallMs: number
  loadMs?: number
  promptEvalMs?: number
  evalMs?: number
  promptEvalCount?: number
  evalCount?: number
  promptEvalCachedCount?: number
  promptTps?: number
  genTps?: number

  peakContextTokens?: number
  doneReason?: string
  toolCalls: string[]
  output: string
  outputTruncated: boolean
}

export interface AbRunSummary {
  id: string
  createdAt: string
  cells: number
  tasks: number
  results: number
}

export interface AbRunRecord {
  id: string
  createdAt: string
  blind: boolean

  blindMap?: Record<string, number>
  cells: AbCellSpec[]
  tasks: AbTaskSpec[]
  results: AbResult[]
  aborted?: boolean
}

export function verdictAbResult(input: {
  content: string
  doneReason?: string
  error?: string
  toolCalls: string[]
  expectTool?: string
  expectText?: string
}): AbVerdict {
  if (input.error) return 'error'
  if (input.doneReason === 'length') return 'capped'
  if (!input.content.trim() && input.toolCalls.length === 0) return 'empty'
  if (input.expectTool && !input.toolCalls.includes(input.expectTool)) return 'fail'
  if (input.expectText && !input.content.toLowerCase().includes(input.expectText.toLowerCase())) {
    return 'fail'
  }
  return 'pass'
}

export function assignBlindLabels(
  cellCount: number,
  random: () => number = Math.random
): { labels: string[]; map: Record<string, number> } {
  const order = Array.from({ length: cellCount }, (_, i) => i)
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const labels: string[] = []
  const map: Record<string, number> = {}
  order.forEach((cellIndex, position) => {
    const label = String.fromCharCode(65 + position)
    labels[cellIndex] = label
    map[label] = cellIndex
  })
  return { labels, map }
}
