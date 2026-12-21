import { spawn } from '../platform/process'
import { settingsService } from './SettingsService'
import { isWindows } from '@shared/platform'
import { resolveLoginShellPATH } from '../platform'
import type { OllamaPullProgress } from '@shared/ollamaRegistry'
import { parseOllamaContextLength } from '../adapters/http-agentic/providers/catalogFields'
import { throttleProgress } from '../util/throttleProgress'

/** What `/api/show` tells us about an installed model. */
export interface OllamaModelProbe {
  tools: boolean
  /** `capabilities` includes `"vision"` — the model accepts image input. */
  vision?: boolean
  /** `capabilities` includes `"thinking"` — the model streams `message.thinking`. */
  thinking?: boolean
  /** Model accepts `"low" | "medium" | "high"` for top-level `think` (true for `gpt-oss`). */
  thinkLevels?: boolean
  /** Native context window (`model_info.*.context_length`); undefined = unknown. */
  contextLength?: number
  /** Layers Ollama can place on the GPU: `<arch>.block_count` plus the output layer. */
  layerCount?: number
}

export class OllamaService {
  private activeStreams = new Map<string, AbortController>()
  private activePulls = new Map<string, AbortController>()
  /** Cache of `/api/show` probe results — stable per installed model. */
  private probeCache = new Map<string, OllamaModelProbe>()
  /** Names from the last successful `listModels`, for callers that must not hit the daemon. */
  private lastListed: string[] | null = null

  private getBaseUrl(): string {
    return (settingsService.get('ollama.baseUrl') as string) || 'http://localhost:11434'
  }

  async generate(
    prompt: string,
    model: string,
    options?: {
      format?: 'json'
      timeoutMs?: number
      /** Base64 images, for a vision model. */
      images?: string[]
      /** Runtime fields from `toOllamaWire` (options, think, keep_alive). */
      wire?: {
        options?: Record<string, number>
        think?: boolean | string
        keep_alive?: string | number
      }
    }
  ): Promise<string> {
    return this.callWithAutoStart(async () => {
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

  async chat(
    messages: Array<{ role: string; content: string }>,
    model: string,
    options?: { format?: 'json'; timeoutMs?: number }
  ): Promise<string> {
    return this.callWithAutoStart(async () => {
      const url = `${this.getBaseUrl()}/api/chat`
      const body = {
        model,
        messages,
        stream: false,
        ...(options?.format ? { format: options.format } : {})
      }
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options?.timeoutMs ?? 60000)
      })
      if (!res.ok) {
        if (res.status === 404) throw new OllamaModelNotFoundError(model)
        throw new Error(`Ollama chat failed: ${res.status} ${res.statusText}`)
      }
      const data = await res.json()
      return data.message?.content as string
    })
  }

  async chatStream(
    sessionId: string,
    messages: Array<{ role: string; content: string }>,
    model: string,
    onToken: (token: string) => void,
    options?: { numCtx?: number }
  ): Promise<void> {
    const controller = new AbortController()
    this.activeStreams.set(sessionId, controller)

    try {
      await this.callWithAutoStart(async () => {
        const url = `${this.getBaseUrl()}/api/chat`
        const body = {
          model,
          messages,
          stream: true,
          ...(options?.numCtx ? { options: { num_ctx: options.numCtx } } : {})
        }
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal
        })
        if (!res.ok) {
          if (res.status === 404) throw new OllamaModelNotFoundError(model)
          throw new Error(`Ollama chat failed: ${res.status} ${res.statusText}`)
        }

        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        while (true) {
          const { done, value } = await reader.read()
          if (done) break

          buffer += decoder.decode(value, { stream: true })
          const lines = buffer.split('\n')
          buffer = lines.pop()!

          for (const line of lines) {
            if (!line.trim()) continue
            try {
              const chunk = JSON.parse(line)
              if (chunk.message?.content) {
                onToken(chunk.message.content)
              }
            } catch {
              /* skip malformed lines */
            }
          }
        }

        if (buffer.trim()) {
          try {
            const chunk = JSON.parse(buffer)
            if (chunk.message?.content) {
              onToken(chunk.message.content)
            }
          } catch {
            /* skip */
          }
        }
      })
    } finally {
      this.activeStreams.delete(sessionId)
    }
  }

  abortStream(sessionId: string): void {
    const controller = this.activeStreams.get(sessionId)
    if (controller) {
      controller.abort()
      this.activeStreams.delete(sessionId)
    }
  }

  async listModels(): Promise<Array<{ name: string; size: number; modified_at: string }>> {
    const models = await this.callWithAutoStart(
      async (): Promise<Array<{ name: string; size: number; modified_at: string }>> => {
        const url = `${this.getBaseUrl()}/api/tags`
        const res = await fetch(url)
        if (!res.ok) throw new Error(`Ollama listModels failed: ${res.status}`)
        const data = await res.json()
        return data.models ?? []
      }
    )
    this.lastListed = models.map((m) => m.name)
    return models
  }

  /**
   * Installed model names as of the last successful `listModels`, or null
   * before one. Never touches (or starts) the daemon — for hot paths such as
   * tool descriptions that only want what Kleron already knows.
   */
  cachedModelNames(): string[] | null {
    return this.lastListed ? [...this.lastListed] : null
  }

  /**
   * `/api/show` for a model — its `capabilities` array reports native features
   * (`"tools"`, `"vision"`, `"thinking"`, …). The native endpoint is the source
   * of truth; the OpenAI-compat `/v1` path exposes no such metadata.
   */
  async showModel(name: string): Promise<{
    capabilities?: string[]
    details?: { family?: string; families?: string[] }
    model_info?: Record<string, unknown>
  }> {
    return this.callWithAutoStart(async () => {
      const res = await fetch(`${this.getBaseUrl()}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      })
      if (!res.ok) throw new Error(`Failed to show model: ${res.status} ${await res.text()}`)
      return res.json()
    })
  }

  /**
   * Probe a model's native tool-calling and vision support (`capabilities`
   * includes `"tools"` / `"vision"`) and context window. Cached per model — the answer is stable
   * until the model is re-pulled or deleted (both invalidate the cache).
   * Failures resolve to tool-less / unknown context and are NOT cached, so a
   * transient error can retry.
   */
  async probeModel(model: string): Promise<OllamaModelProbe> {
    const cached = this.probeCache.get(model)
    if (cached) return cached
    try {
      const info = await this.showModel(model)
      const caps = Array.isArray(info.capabilities) ? info.capabilities : []
      const details = info.details
      const isGptOss =
        details?.family === 'gpt-oss' ||
        (Array.isArray(details?.families) && details.families.includes('gpt-oss')) ||
        /^gpt-oss/i.test(model)
      const thinking = caps.includes('thinking')
      // Architecture-qualified on purpose: a vision tower has its own `*.vision.block_count`.
      const arch = info.model_info?.['general.architecture']
      const blocks = typeof arch === 'string' ? info.model_info?.[`${arch}.block_count`] : undefined
      const probe: OllamaModelProbe = {
        tools: caps.includes('tools'),
        vision: caps.includes('vision'),
        thinking,
        ...(thinking && isGptOss && { thinkLevels: true }),
        contextLength: parseOllamaContextLength(info),
        ...(typeof blocks === 'number' && { layerCount: blocks + 1 })
      }
      this.probeCache.set(model, probe)
      return probe
    } catch {
      // daemon down or model unknown: report no capabilities (not cached, so it is re-probed)
      return { tools: false }
    }
  }

  async supportsTools(model: string): Promise<boolean> {
    return (await this.probeModel(model)).tools
  }

  /**
   * Pull a model, streaming NDJSON progress from `/api/pull`. Ollama reports
   * per-layer `completed`/`total` byte counts plus textual `status` phases
   * (pulling manifest → downloading → verifying → success). Abortable via
   * `abortPull(model)`; an aborted fetch rejects with an AbortError that the
   * IPC handler maps to `{ ok: true, aborted: true }`.
   */
  async pullModel(model: string, onProgress: (p: OllamaPullProgress) => void): Promise<void> {
    const controller = new AbortController()
    this.activePulls.set(model, controller)

    try {
      await this.callWithAutoStart(async () => {
        const url = `${this.getBaseUrl()}/api/pull`
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: model, stream: true }),
          signal: controller.signal
        })
        if (!res.ok) {
          if (res.status === 404) throw new OllamaModelNotFoundError(model)
          throw new Error(`Ollama pull failed: ${res.status} ${res.statusText}`)
        }

        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        // One NDJSON line per network chunk — throttle so the renderer isn't
        // re-laid-out thousands of times a second. Phase changes pass through.
        const progress = throttleProgress(onProgress, { key: (p) => p.status })

        const handleLine = (line: string): void => {
          if (!line.trim()) return
          let chunk: {
            status?: string
            error?: string
            total?: number
            completed?: number
          }
          try {
            chunk = JSON.parse(line)
          } catch {
            // a partial or non-JSON NDJSON line; skip it, per-chunk so not logged
            return
          }
          if (chunk.error) throw new Error(chunk.error)
          const total = chunk.total ?? 0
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
        // Keep the cached listing current without another /api/tags round trip.
        if (this.lastListed && !this.lastListed.includes(model)) this.lastListed.push(model)
      })
    } finally {
      this.activePulls.delete(model)
      // A re-pull can change capabilities — drop any stale probe answer.
      this.probeCache.delete(model)
    }
  }

  abortPull(model: string): void {
    const controller = this.activePulls.get(model)
    if (controller) {
      controller.abort()
      this.activePulls.delete(model)
    }
  }

  async deleteModel(model: string): Promise<void> {
    return this.callWithAutoStart(async () => {
      const url = `${this.getBaseUrl()}/api/delete`
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: model })
      })
      if (!res.ok) {
        if (res.status === 404) throw new OllamaModelNotFoundError(model)
        throw new Error(`Ollama delete failed: ${res.status} ${res.statusText}`)
      }
      this.probeCache.delete(model)
      // A bare name deletes its `:latest` tag; drop both spellings from the cache.
      this.lastListed =
        this.lastListed?.filter((n) => n !== model && n !== `${model}:latest`) ?? null
    })
  }

  private async callWithAutoStart<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (err) {
      if (this.isConnectionError(err)) {
        await this.tryAutoStart()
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

  /** The auto-start in flight, shared by every call that hits a refused connection. */
  private autoStart: Promise<void> | null = null
  /** The last failed auto-start; calls inside the cooldown fail at once with the same error. */
  private autoStartFailure: { at: number; error: unknown } | null = null

  private async tryAutoStart(): Promise<void> {
    const failure = this.autoStartFailure
    // The same error, so "not installed" stays "not installed" for the whole cooldown.
    if (failure && Date.now() - failure.at < 60_000) throw failure.error
    this.autoStart ??= this.startOllama()
      .catch((error) => {
        this.autoStartFailure = { at: Date.now(), error }
        throw error
      })
      .finally(() => {
        this.autoStart = null
      })
    return this.autoStart
  }

  private async startOllama(): Promise<void> {
    // No shell: through `cmd` the server opens a visible terminal window that `windowsHide`
    // does not hide, and a missing binary only shows up after the poll times out. Without
    // it, a missing `ollama` is an ENOENT `error` event straight away.
    //
    // Not detached on Windows: a detached child has no console, so each helper process the
    // server launches (its GPU probes, its model runners) opens a console window of its own.
    // Attached with `windowsHide`, the server owns one hidden console and they inherit it.
    // The cost: Windows then stops a server Kleron started when Kleron quits.
    const loginPath = resolveLoginShellPATH()
    await new Promise<void>((resolve, reject) => {
      const child = spawn('ollama', ['serve'], {
        detached: !isWindows(),
        stdio: 'ignore',
        windowsHide: true,
        // As the install check does: launched from the Dock or a desktop entry, the app's own
        // PATH lacks Homebrew and /usr/local/bin, where `ollama` usually lives.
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

    // Poll until ready or timeout (~5s). A failed start puts later calls into a 1-minute cooldown.
    const start = Date.now()
    while (Date.now() - start < 5000) {
      await new Promise((r) => setTimeout(r, 500))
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

export class OllamaNotReadyError extends Error {
  constructor() {
    super('Ollama did not start within timeout')
    this.name = 'OllamaNotReadyError'
  }
}

export const ollamaService = new OllamaService()
