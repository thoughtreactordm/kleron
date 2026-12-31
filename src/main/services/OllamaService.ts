import { spawn } from '../platform/process'
import { settingsService } from './SettingsService'
import { isWindows } from '@shared/platform'
import { resolveLoginShellPATH } from '../platform'
import { isLoopbackUrl, ollamaBaseUrl } from '@shared/ollama'
import type { OllamaPullProgress } from '@shared/ollamaRegistry'
import { parseOllamaContextLength } from '../adapters/http-agentic/providers/catalogFields'
import { throttleProgress } from '../util/throttleProgress'
import { modelKey } from '@shared/catalog/modelName'
import type { SecurityOrigin } from '@shared/security/types'
import { ollamaCatalogStore } from './OllamaCatalogStore'
import { ollamaDiskFreeBytes } from './ollamaDisk'
import { ollamaLedger, type DaemonModel } from './OllamaLedgerService'
import {
  assertModelDeletable,
  assertModelLoadable,
  canUseTools,
  isModelLoadable,
  type DeleteConsent
} from './ollamaPolicy'
import {
  assertPullName,
  inspectPull,
  redeemVersionOverride,
  type PullInspection
} from './ollamaPullGate'
import { GuardedPull, type PullVerifyDeps } from './ollamaPullVerify'

/** What `/api/show` tells us about an installed model. */
export interface OllamaModelProbe {
  tools: boolean
  vision?: boolean
  thinking?: boolean
  /** Takes `"low" | "medium" | "high"` for `think`, not only on and off. */
  thinkLevels?: boolean
  contextLength?: number
  /** Layers Ollama can place on the GPU: the model's blocks plus the output layer. */
  layerCount?: number
  /** Layers with a cache over the whole context. */
  kvLayers?: number
  /** Layers whose cache stops growing at `swaWindow` tokens. */
  swaLayers?: number
  swaWindow?: number
  swaHeadDim?: number
  parameterCount?: number
  kvHeads?: number
  headDim?: number
  /** Has a vision part, which needs GPU memory of its own. */
  visionTower?: boolean
}

export interface OllamaLoadedModel {
  name: string
  size: number
  sizeVram: number
  contextLength?: number
}

export class OllamaService {
  private activePulls = new Map<string, AbortController>()
  private guardedPulls = new Map<string, GuardedPull>()

  /** Doesn't change while a model is installed; `forgetProbe` drops it after a pull or delete. */
  private probeCache = new Map<string, OllamaModelProbe>()

  /** Names from the last successful `listModels`, for callers that must not reach the server. */
  private lastListed: string[] | null = null

  private getBaseUrl(): string {
    return ollamaBaseUrl(settingsService.get('ollama.baseUrl'))
  }

  async generate(
    prompt: string,
    model: string,
    options?: {
      format?: 'json'
      timeoutMs?: number

      images?: string[]

      wire?: {
        options?: Record<string, number>
        think?: boolean | string
        keep_alive?: string | number
      }
    }
  ): Promise<string> {
    return this.callWithAutoStart(async () => {
      assertModelLoadable(model)
      const url = `${this.getBaseUrl()}/api/generate`
      const body = {
        model,
        prompt,
        stream: false,
        ...(options?.format ? { format: options.format } : {}),
        ...(options?.images?.length ? { images: options.images } : {}),
        ...(options?.wire ?? {})
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options?.timeoutMs ?? 60000)
      })
      if (!res.ok) {
        if (res.status === 404) throw new OllamaModelNotFoundError(model)
        throw new Error(`Ollama generate failed: ${res.status} ${res.statusText}`)
      }
      const data = await res.json()
      return data.response as string
    })
  }

  async listModels(
    baseUrl = this.getBaseUrl()
  ): Promise<Array<DaemonModel & { modified_at: string }>> {
    assertOllamaEnabled()
    const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(5000) })
    if (!res.ok) throw new Error(`Ollama listModels failed: ${res.status}`)
    const models: Array<DaemonModel & { modified_at: string }> = (await res.json()).models ?? []
    this.lastListed = models.map((m) => m.name)
    if (ollamaLedger.isReadable()) ollamaLedger.reconcile(models, baseUrl)
    return models
  }

  /** Everything a pull would check, without pulling. Starts Ollama if needed, as a pull does. */
  async previewPull(model: string): Promise<PullInspection> {
    assertOllamaEnabled()
    assertPullName(model, 'user')
    return this.callWithAutoStart(() => inspectPull(model, 'user', this.pullDeps(), false))
  }

  async listLoadedModels(): Promise<OllamaLoadedModel[]> {
    if (!isOllamaEnabled()) return []
    try {
      const res = await fetch(`${this.getBaseUrl()}/api/ps`, {
        signal: AbortSignal.timeout(3000)
      })
      if (!res.ok) return []
      const data = (await res.json()) as {
        models?: Array<{
          name?: string
          size?: number
          size_vram?: number
          context_length?: number
        }>
      }
      return (data.models ?? []).flatMap((m) =>
        typeof m.name === 'string'
          ? [
              {
                name: m.name,
                size: m.size ?? 0,
                sizeVram: m.size_vram ?? 0,
                ...(typeof m.context_length === 'number' && {
                  contextLength: m.context_length
                })
              }
            ]
          : []
      )
    } catch {
      return []
    }
  }

  /** Null before the first listing. Never starts Ollama, so hot paths can call it. */
  cachedModelNames(): string[] | null {
    if (!isOllamaEnabled()) return []
    return this.lastListed ? this.lastListed.filter(isModelLoadable) : null
  }

  /** The native endpoint: the OpenAI-style `/v1` path doesn't report capabilities. */
  async showModel(
    name: string,
    baseUrl = this.getBaseUrl()
  ): Promise<{
    capabilities?: string[]
    details?: { family?: string; families?: string[]; parameter_size?: string }
    model_info?: Record<string, unknown>
    template?: string
    system?: string
  }> {
    return this.callWithAutoStart(async () => {
      const res = await fetch(`${baseUrl}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: name })
      })
      if (!res.ok) throw new Error(`Failed to show model: ${res.status} ${await res.text()}`)
      return res.json()
    })
  }

  /** A failure means no tools and no facts. It isn't cached, so the next call tries again. */
  async probeModel(model: string): Promise<OllamaModelProbe> {
    if (!isOllamaEnabled()) return { tools: false }
    const limit = (probe: OllamaModelProbe): OllamaModelProbe =>
      probe.tools && !canUseTools(model) ? { ...probe, tools: false } : probe
    const cached = this.probeCache.get(model)
    if (cached) return limit(cached)
    try {
      const info = await this.showModel(model)
      const caps = Array.isArray(info.capabilities) ? info.capabilities : []
      const details = info.details
      const isGptOss =
        details?.family === 'gpt-oss' ||
        (Array.isArray(details?.families) && details.families.includes('gpt-oss')) ||
        /^gpt-oss/i.test(model)
      const thinking = caps.includes('thinking')
      // By architecture on purpose: a vision part has its own `*.vision.block_count`.
      const arch = info.model_info?.['general.architecture']
      const blocks = typeof arch === 'string' ? info.model_info?.[`${arch}.block_count`] : undefined

      const mi = info.model_info ?? {}
      const numAt = (key: string): number | undefined =>
        typeof mi[key] === 'number' && Number.isFinite(mi[key] as number)
          ? (mi[key] as number)
          : undefined
      const archKey = (suffix: string): number | undefined =>
        typeof arch === 'string' ? numAt(`${arch}.${suffix}`) : undefined
      let parameterCount = numAt('general.parameter_count')
      if (parameterCount === undefined && typeof details?.parameter_size === 'string') {
        const m = details.parameter_size.match(/([\d.]+)\s*([BMK])?/i)
        if (m) {
          const mult = { B: 1e9, M: 1e6, K: 1e3 }[(m[2] ?? 'B').toUpperCase() as 'B' | 'M' | 'K']
          parameterCount = parseFloat(m[1]) * mult
        }
      }
      const rawKvHeads =
        typeof arch === 'string' ? mi[`${arch}.attention.head_count_kv`] : undefined
      let kvHeads: number | undefined
      let kvLayers: number | undefined
      let swaLayers: number | undefined
      let swaWindow: number | undefined
      let swaHeadDim: number | undefined
      if (Array.isArray(rawKvHeads)) {
        // Hybrid SSM/attention models emit 0 for non-attention layers; average only KV layers.
        const active = rawKvHeads.filter(
          (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
        )
        if (active.length > 0) {
          kvLayers = active.length
          kvHeads = active.reduce((sum, v) => sum + v, 0) / active.length
        }
      } else {
        kvHeads = archKey('attention.head_count_kv')
      }
      if (kvLayers === undefined && typeof blocks === 'number') {
        const swaPattern =
          typeof arch === 'string' ? mi[`${arch}.attention.sliding_window_pattern`] : undefined
        const swa = archKey('attention.sliding_window')
        const fullInterval = archKey('full_attention_interval')
        if (Array.isArray(swaPattern) && swaPattern.length > 0 && swa) {
          // The last `shared_kv_layers` layers reuse an earlier layer's cache.
          const own = swaPattern.slice(
            0,
            swaPattern.length - (archKey('attention.shared_kv_layers') ?? 0)
          )
          swaLayers = own.filter((v) => v === true).length
          kvLayers = own.length - swaLayers
          swaWindow = swa
          swaHeadDim = archKey('attention.key_length_swa') ?? archKey('attention.value_length_swa')
        } else if (fullInterval && fullInterval > 1) {
          kvLayers = Math.floor(blocks / fullInterval)
        } else {
          kvLayers = blocks
        }
      }
      const embedding = archKey('embedding_length')
      const heads = archKey('attention.head_count')
      const headDim =
        archKey('attention.key_length') ??
        archKey('attention.value_length') ??
        (embedding && heads ? embedding / heads : undefined)
      const visionTower = Object.keys(mi).some(
        (k) => k.includes('vision') && k.endsWith('block_count')
      )
      const probe: OllamaModelProbe = {
        tools: caps.includes('tools'),
        vision: caps.includes('vision'),
        thinking,
        ...(thinking && isGptOss && { thinkLevels: true }),
        contextLength: parseOllamaContextLength(info),
        ...(typeof blocks === 'number' && { layerCount: blocks + 1 }),
        ...(kvLayers !== undefined && { kvLayers }),
        ...(swaLayers !== undefined && { swaLayers }),
        ...(swaWindow !== undefined && { swaWindow }),
        ...(swaHeadDim !== undefined && { swaHeadDim }),
        ...(parameterCount !== undefined && { parameterCount }),
        ...(kvHeads !== undefined && { kvHeads }),
        ...(headDim !== undefined && { headDim }),
        ...(visionTower && { visionTower })
      }
      this.probeCache.set(model, probe)
      return limit(probe)
    } catch {
      return { tools: false }
    }
  }

  /** The version the running daemon reports, or null when it gives no usable answer. */
  async daemonVersion(baseUrl = this.getBaseUrl()): Promise<string | null> {
    const res = await fetch(`${baseUrl}/api/version`, {
      signal: AbortSignal.timeout(5000)
    })
    if (!res.ok) return null
    const body = (await res.json()) as { version?: unknown }
    return typeof body.version === 'string' ? body.version : null
  }

  /** What the pull checks need from the daemon, the disk and the settings. */
  pullDeps(self?: string): PullVerifyDeps {
    const mib = (key: 'ollama.diskBudgetMiB' | 'ollama.diskReserveMiB'): number =>
      Number(settingsService.get(key)) || 0
    // One address for the whole pull, so a change of server can't check the wrong one.
    const baseUrl = this.getBaseUrl()
    return {
      baseUrl,
      models: () => this.listModels(baseUrl),
      daemonVersion: () => this.daemonVersion(baseUrl),
      freeBytes: ollamaDiskFreeBytes,
      limits: () => ({
        budgetMiB: mib('ollama.diskBudgetMiB'),
        reserveMiB: mib('ollama.diskReserveMiB')
      }),
      catalogEntry: (key) => ollamaCatalogStore.bundledEntry(key),
      pendingBytes: () =>
        [...this.guardedPulls]
          .filter(([key]) => self === undefined || key !== modelKey(self))
          .reduce((sum, [, pull]) => sum + (pull.plan.expectedBytes ?? pull.totalBytes()), 0),
      show: (model) => this.showModel(model, baseUrl)
    }
  }

  /** Every download goes through here: checked first, quarantined, then checked again. */
  async pullModel(
    model: string,
    onProgress: (p: OllamaPullProgress) => void,
    origin: SecurityOrigin = 'user',
    opts: { overrideToken?: string } = {}
  ): Promise<void> {
    assertOllamaEnabled()
    const name = assertPullName(model, origin)
    const deps = this.pullDeps(name)
    const { baseUrl } = deps
    const { overrideToken } = opts
    const versionOverride =
      overrideToken !== undefined && redeemVersionOverride(overrideToken, name, baseUrl)
    if (overrideToken !== undefined && !versionOverride) {
      throw new Error(`Your go-ahead to fetch ${name} has run out. Check the model again.`)
    }
    if (this.activePulls.has(model)) throw new Error(`${name} is already downloading.`)
    const controller = new AbortController()
    this.activePulls.set(model, controller)
    const state: { guard?: GuardedPull } = {}

    try {
      await this.callWithAutoStart(async () => {
        state.guard ??= await GuardedPull.begin(name, origin, deps, { versionOverride })
        const guard = state.guard
        this.guardedPulls.set(modelKey(name), guard)
        let succeeded = false
        const url = `${baseUrl}/api/pull`
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: name, stream: true }),
          signal: controller.signal
        })
        if (!res.ok) {
          if (res.status === 404) throw new OllamaModelNotFoundError(model)
          throw new Error(`Ollama pull failed: ${res.status} ${res.statusText}`)
        }

        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        const progress = throttleProgress(onProgress, { key: (p) => p.status })

        const handleLine = (line: string): void => {
          if (!line.trim()) return
          let chunk: {
            status?: string
            error?: string
            total?: number
            completed?: number
            digest?: string
          }
          try {
            chunk = JSON.parse(line)
          } catch {
            // A partial line; not logged, because it could happen for every chunk.
            return
          }
          if (chunk.error) throw new Error(chunk.error)
          if (chunk.status === 'success') succeeded = true
          const total = chunk.total ?? 0
          guard.onLayer(chunk.digest, total)
          const received = chunk.completed ?? 0
          progress.push({
            model,
            status: chunk.status ?? '',
            received,
            total,
            fraction: total > 0 ? received / total : -1
          })
        }

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop()!
          for (const line of lines) handleLine(line)
        }
        if (buffer.trim()) handleLine(buffer)
        progress.flush()
        if (!succeeded) throw new Error('Ollama stopped before the download finished. Try again.')

        if (this.lastListed && !this.lastListed.includes(name)) this.lastListed.push(name)
      })
      await state.guard?.finish()
    } catch (err) {
      controller.abort()
      await state.guard?.fail()
      throw err
    } finally {
      if (this.activePulls.get(model) === controller) this.activePulls.delete(model)
      if (state.guard) this.guardedPulls.delete(modelKey(name))
      this.forgetProbe(name)
    }
  }

  forgetProbe(model: string): void {
    const key = modelKey(model)
    for (const cached of [...this.probeCache.keys()]) {
      if (modelKey(cached) === key) this.probeCache.delete(cached)
    }
  }

  abortAll(): void {
    for (const model of [...this.activePulls.keys()]) this.abortPull(model)
  }

  abortPull(model: string): void {
    const controller = this.activePulls.get(model)
    if (controller) {
      controller.abort()
      this.activePulls.delete(model)
    }
  }

  async deleteModel(
    model: string,
    consent: DeleteConsent = { reason: 'user-click' }
  ): Promise<void> {
    return this.callWithAutoStart(async () => {
      assertModelDeletable(model, consent)
      const baseUrl = this.getBaseUrl()
      const url = `${baseUrl}/api/delete`
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model })
      })
      if (!res.ok) {
        if (res.status === 404) throw new OllamaModelNotFoundError(model)
        throw new Error(`Ollama delete failed: ${res.status} ${res.statusText}`)
      }
      this.forgetProbe(model)
      ollamaLedger.remove(model, baseUrl)
      // A name without a tag deletes its `:latest` tag.
      this.lastListed =
        this.lastListed?.filter((n) => n !== model && n !== `${model}:latest`) ?? null
    })
  }

  private async callWithAutoStart<T>(fn: () => Promise<T>): Promise<T> {
    assertOllamaEnabled()
    try {
      return await fn()
    } catch (err) {
      if (this.isConnectionError(err)) {
        const baseUrl = this.getBaseUrl()
        if (!isLoopbackUrl(baseUrl)) throw new OllamaUnreachableError(baseUrl)
        await this.tryAutoStart()
        assertOllamaEnabled()
        return await fn()
      }
      throw err
    }
  }

  private isConnectionError(err: unknown): boolean {
    if (err instanceof OllamaModelNotFoundError) return false
    if (err instanceof Error && err.name === 'TimeoutError') return false
    const msg = err instanceof Error ? err.message : String(err)
    return (
      msg.includes('ECONNREFUSED') ||
      msg.includes('fetch failed') ||
      msg.includes('Failed to fetch')
    )
  }

  /** The start in progress, shared by every call that finds Ollama not running. */
  private autoStart: Promise<void> | null = null
  /** For a minute after a failed start, calls fail at once with the same error. */
  private autoStartFailure: { at: number; error: unknown } | null = null

  private async tryAutoStart(): Promise<void> {
    const failure = this.autoStartFailure
    if (failure && Date.now() - failure.at < 60_000) throw failure.error
    this.autoStart ??= this.startOllama()
      .catch((error) => {
        if (!(error instanceof OllamaDisabledError)) {
          this.autoStartFailure = { at: Date.now(), error }
        }
        throw error
      })
      .finally(() => {
        this.autoStart = null
      })
    return this.autoStart
  }

  private async startOllama(): Promise<void> {
    const loginPath = resolveLoginShellPATH()
    // No shell: `cmd` opens a window that `windowsHide` doesn't hide. Not detached on Windows: every
    // helper Ollama starts would open its own window. The cost is that Ollama stops with Kleron there.
    await new Promise<void>((resolve, reject) => {
      const child = spawn('ollama', ['serve'], {
        detached: !isWindows(),
        stdio: 'ignore',
        windowsHide: true,
        // An app started from the Dock lacks Homebrew's folder and /usr/local/bin in its PATH.
        env: { ...process.env, ...(loginPath && { PATH: loginPath }) }
      })
      child.once('error', (e: NodeJS.ErrnoException) =>
        reject(e.code === 'ENOENT' ? new OllamaNotInstalledError() : e)
      )
      child.once('spawn', () => {
        child.unref()
        resolve()
      })
    })

    const start = Date.now()
    while (Date.now() - start < 5000) {
      await new Promise((r) => setTimeout(r, 500))
      assertOllamaEnabled()
      try {
        const res = await fetch(`${this.getBaseUrl()}/api/tags`)
        if (res.ok) return
      } catch {
        /* keep polling */
      }
    }
    throw new OllamaNotReadyError()
  }
}

export function isOllamaEnabled(): boolean {
  return settingsService.get('ollama.enabled') !== false
}

export function assertOllamaEnabled(): void {
  if (!isOllamaEnabled()) throw new OllamaDisabledError()
}

export class OllamaDisabledError extends Error {
  constructor() {
    super('Local models are turned off. Turn them on in Settings → Local Models.')
    this.name = 'OllamaDisabledError'
  }
}

export class OllamaModelNotFoundError extends Error {
  constructor(public model: string) {
    super(`Model '${model}' not found`)
    this.name = 'OllamaModelNotFoundError'
  }
}

export class OllamaNotInstalledError extends Error {
  constructor() {
    super('Ollama is not installed')
    this.name = 'OllamaNotInstalledError'
  }
}

/** Ollama runs on another machine, which Kleron can't start. */
export class OllamaUnreachableError extends Error {
  constructor(baseUrl: string) {
    super(
      `Couldn't reach Ollama at ${baseUrl}. Check that it is running there, or change the address in Settings → Local Models.`
    )
    this.name = 'OllamaUnreachableError'
  }
}

export class OllamaNotReadyError extends Error {
  constructor() {
    super('Ollama did not start within timeout')
    this.name = 'OllamaNotReadyError'
  }
}

export const ollamaService = new OllamaService()
