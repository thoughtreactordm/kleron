// OllamaHwfitService - machine/inventory probe feeding the pure recommender.
import { execFile } from '../platform/process'
import { promisify } from 'node:util'
import * as os from 'node:os'
import { readdir, readFile } from 'node:fs/promises'
import * as path from 'node:path'
import { ollamaService, type OllamaLoadedModel } from './OllamaService'
import { settingsService } from './SettingsService'
import { recordDiagnostic } from '../diagnostics/record'
import { isModelLoadable } from './ollamaPolicy'
import { isLoopbackUrl } from '@shared/ollama'
import { ollamaModelKey } from '@shared/ollamaRuntime'
import {
  kvQuantOf,
  maxLoadedModelsOf,
  parseAmdSmiJson,
  parseAppleGpu,
  parseDrmVram,
  parseNvidiaSmiCsv,
  parseRocmSmiJson,
  parseWindowsAdapters,
  recommendHwfit,
  type HwfitGpuFacts,
  type HwfitMachine,
  type HwfitModelFacts,
  type HwfitRecommendation
} from '@shared/ollamaHwfit'

const execFileAsync = promisify(execFile)

export { parseNvidiaSmiCsv }

const PROBE_TIMEOUT_MS = 3000
/** PowerShell alone can take seconds to start. */
const POWERSHELL_TIMEOUT_MS = 10_000

/** '' when the tool is missing or fails, which is normal: each machine has only a few of them. */
async function output(file: string, args: string[], timeout = PROBE_TIMEOUT_MS): Promise<string> {
  try {
    return String((await execFileAsync(file, args, { timeout })).stdout)
  } catch {
    return ''
  }
}

async function probeNvidia(): Promise<HwfitGpuFacts | null> {
  const query = ['--query-gpu=name,memory.total,memory.used', '--format=csv,noheader,nounits']
  return parseNvidiaSmiCsv(await output('nvidia-smi', query))
}

async function probeApple(): Promise<HwfitGpuFacts | null> {
  const [memsize, wiredLimit, displays] = await Promise.all([
    output('sysctl', ['-n', 'hw.memsize']),
    output('sysctl', ['-n', 'iogpu.wired_limit_mb']),
    output('system_profiler', ['SPDisplaysDataType', '-json'], POWERSHELL_TIMEOUT_MS)
  ])
  return parseAppleGpu(memsize, wiredLimit, displays)
}

const DRM_DIR = '/sys/class/drm'

/** Only the amdgpu driver has these files; other cards and connectors are skipped. */
async function readDrmCards(): Promise<Array<{ total: string; used: string }>> {
  const entries = await readdir(DRM_DIR).catch(() => []) // no graphics driver, or a container
  const read = (card: string, file: string): Promise<string> =>
    readFile(path.posix.join(DRM_DIR, card, 'device', file), 'utf8').catch(() => '') // not amdgpu
  return Promise.all(
    entries
      .filter((name) => /^card\d+$/.test(name))
      .map(async (card) => ({
        total: await read(card, 'mem_info_vram_total'),
        used: await read(card, 'mem_info_vram_used')
      }))
  )
}

async function probeAmdLinux(ramMiB: number): Promise<HwfitGpuFacts | null> {
  const [names, usage] = await Promise.all([
    output('amd-smi', ['static', '--asic', '--json']),
    output('amd-smi', ['metric', '--mem-usage', '--json'])
  ])
  return (
    parseAmdSmiJson(names, usage, ramMiB) ??
    parseRocmSmiJson(
      await output('rocm-smi', ['--showproductname', '--showmeminfo', 'vram', '--json']),
      ramMiB
    ) ??
    parseDrmVram(await readDrmCards(), ramMiB)
  )
}

/**
 * Reads the 64-bit size, as AdapterRAM stops at 4 GB. It starts from the cards that are present,
 * because the class key keeps entries of removed cards and old drivers.
 */
const WINDOWS_GPU_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$control = 'HKLM:\\SYSTEM\\CurrentControlSet'
$cards = foreach ($adapter in Get-CimInstance Win32_VideoController) {
  $driver = (Get-ItemProperty -LiteralPath "$control\\Enum\\$($adapter.PNPDeviceID)").Driver
  if (-not $driver) { continue }
  $key = Get-ItemProperty -LiteralPath "$control\\Control\\Class\\$driver"
  $bytes = $key.'HardwareInformation.qwMemorySize'
  if ($bytes -is [byte[]]) { $bytes = [BitConverter]::ToUInt64($bytes, 0) }
  if ($bytes) { @{ name = "$($key.DriverDesc)"; bytes = "$bytes" } }
}
ConvertTo-Json -Compress -InputObject @($cards)
`

async function probeWindows(ramMiB: number): Promise<HwfitGpuFacts | null> {
  const encoded = Buffer.from(WINDOWS_GPU_SCRIPT, 'utf16le').toString('base64')
  const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]
  return parseWindowsAdapters(await output('powershell.exe', args, POWERSHELL_TIMEOUT_MS), ramMiB)
}

async function probeGpu(ramMiB: number): Promise<HwfitGpuFacts | null> {
  if (process.platform === 'darwin') return probeApple()
  const nvidia = await probeNvidia()
  if (nvidia) return nvidia
  if (process.platform === 'linux') return probeAmdLinux(ramMiB)
  return process.platform === 'win32' ? probeWindows(ramMiB) : null
}

function ollamaIsRemote(): boolean {
  const baseUrl = settingsService.get('ollama.baseUrl')
  return typeof baseUrl === 'string' && baseUrl !== '' && !isLoopbackUrl(baseUrl)
}

export function manualVramMiB(): number {
  return Number(settingsService.get('ollama.hwfit.manualVramMiB')) || 0
}

const PROBES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'sysctl and system_profiler',
  linux: 'nvidia-smi, amd-smi, rocm-smi and the AMD driver',
  win32: 'nvidia-smi and the Windows registry'
}

// Kleron's own environment, which only matches the server's when both start from the same one.
function localMachine(): Pick<HwfitMachine, 'ramTotalMiB' | 'os' | 'kvQuant' | 'maxLoadedModels'> {
  const kvQuant = kvQuantOf(process.env.OLLAMA_KV_CACHE_TYPE)
  const maxLoadedModels = maxLoadedModelsOf(process.env.OLLAMA_MAX_LOADED_MODELS)
  return {
    ramTotalMiB: Math.round(os.totalmem() / (1024 * 1024)),
    os: `${os.platform()} ${os.release()}`,
    ...(kvQuant && { kvQuant }),
    ...(maxLoadedModels && { maxLoadedModels })
  }
}

/** Nothing is read from this machine when Ollama runs on another one. */
async function probeMachine(): Promise<HwfitMachine> {
  const warnings: string[] = []
  const manual = manualVramMiB()
  const remote = ollamaIsRemote()
  const machine: HwfitMachine = remote
    ? { remote, os: 'remote', warnings }
    : { ...localMachine(), warnings }
  if (!remote) Object.assign(machine, await probeGpu(machine.ramTotalMiB ?? 0))
  if (remote) {
    warnings.push(
      manual > 0
        ? "Ollama runs on another machine, so Kleron didn't check this one's hardware."
        : "Ollama runs on another machine, so Kleron didn't check this one's hardware. Enter that machine's GPU memory under GPU Memory Override, or run an evaluation to measure real speeds."
    )
  }
  if (manual > 0) {
    machine.vramTotalMiB = manual
    machine.vramFreeMiB = manual
    warnings.push(
      `Uses the GPU memory you set (${(manual / 1024).toFixed(1)} GB), not what ${remote ? 'that' : 'this'} machine reports.`
    )
  } else if (!remote && machine.vramTotalMiB === undefined) {
    warnings.push(
      `Kleron couldn't read the GPU memory (it tried ${PROBES[process.platform] ?? 'nvidia-smi'}), so these are estimates only.`
    )
  }
  return machine
}

/** Free GPU memory last seen with no model loaded. */
let idleFreeMiB: number | undefined

export function resetIdleGpuMemory(): void {
  idleFreeMiB = undefined
}

/** Whether Ollama reports far less GPU memory for a model than its file takes, as llama.cpp models do. */
async function underReported(loaded: OllamaLoadedModel[]): Promise<boolean> {
  const installed = await ollamaService.listModels().catch(() => [])
  return loaded.some((m) => {
    const file = installed.find((i) => ollamaModelKey(i.name) === ollamaModelKey(m.name))?.size ?? 0
    // A model partly in main memory reports less on the GPU than in total, and is right.
    return m.sizeVram >= m.size && m.size < file / 2
  })
}

async function probeMachineForModels(): Promise<HwfitMachine> {
  const machine = await probeMachine()
  const { remote, vramFreeMiB, vramTotalMiB } = machine
  if (!remote && vramFreeMiB !== undefined && vramTotalMiB !== undefined) {
    // Ollama unloads a resident model to make room, so its memory counts as free.
    const loaded = await ollamaService.listLoadedModels()
    if (loaded.length === 0) {
      if (manualVramMiB() === 0) idleFreeMiB = vramFreeMiB
      return machine
    }
    const heldMiB = loaded.reduce((sum, m) => sum + m.sizeVram, 0) / (1024 * 1024)
    let free = vramFreeMiB + heldMiB
    if (await underReported(loaded)) {
      if (idleFreeMiB !== undefined) free = Math.max(free, idleFreeMiB)
      else {
        machine.warnings.push(
          "Ollama doesn't report all the GPU memory the loaded model uses, so the free memory shown is too low. Unload it and check again for exact figures."
        )
      }
    }
    machine.vramFreeMiB = Math.min(vramTotalMiB, Math.round(free))
  }
  return machine
}

async function recommend(): Promise<HwfitRecommendation> {
  let enabled = true
  try {
    enabled = settingsService.get('ollama.enabled') !== false
  } catch {
    enabled = true
  }
  if (!enabled) {
    return recommendHwfit(
      { ...localMachine(), warnings: ['Ollama features are disabled in settings.'] },
      []
    )
  }
  const machine = await probeMachineForModels()
  let inventory: Array<{ name: string; size: number }> = []
  try {
    inventory = (await ollamaService.listModels()).filter((m) => isModelLoadable(m.name))
  } catch (err) {
    recordDiagnostic({
      src: 'main',
      level: 'warn',
      tag: 'ollama:hwfit',
      msg: 'could not list models',
      data: { error: err instanceof Error ? err.message : String(err) }
    })
    machine.warnings.push('Ollama unreachable — showing machine probe only.')
  }
  const models: HwfitModelFacts[] = await Promise.all(
    inventory.map(async (m) => {
      const probe = await ollamaService.probeModel(m.name)
      return {
        name: m.name,
        sizeBytes: m.size,
        contextLength: probe.contextLength,
        layerCount: probe.layerCount,
        kvLayers: probe.kvLayers,
        swaLayers: probe.swaLayers,
        swaWindow: probe.swaWindow,
        swaHeadDim: probe.swaHeadDim,
        kvHeads: probe.kvHeads,
        headDim: probe.headDim,
        vision: probe.vision === true || probe.visionTower === true,
        thinking: probe.thinking,
        tools: probe.tools,
        parameterCount: probe.parameterCount
      }
    })
  )
  return recommendHwfit(machine, models)
}

export const ollamaHwfitService = { probeMachine, probeMachineForModels, recommend }
