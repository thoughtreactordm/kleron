// =============================================================================
// DiagnosticsLog — the JSONL sink behind the crash / reload diagnostics.
// =============================================================================
// Pure Node: no Electron import, so it is unit-testable against a temp dir and
// usable before `app` is ready. `mainDiagnostics.ts` owns the singleton and the
// Electron wiring.
//
// Writes are synchronous on purpose. The entries that matter most are the ones
// written in the last milliseconds before a crash or a page reload, and an
// async queue is exactly what gets lost then. Volume is bounded by rotation.
// The file descriptor stays open between writes; call `close()` to release it.
// =============================================================================

import fs from 'fs'
import path from 'path'
import { compactData, truncateText, type DiagDump, type DiagEntry } from '@shared/diagnostics'

export interface DiagnosticsLogOptions {
  filePath: string
  /** Rotate when the file would exceed this many bytes. */
  maxBytes?: number
  /** How many rotated generations to keep (`name.1.jsonl` … `name.N.jsonl`). */
  keepRotated?: number
  /** In-memory tail served to `dump()`. */
  ringSize?: number
  /**
   * When false, the constructor never touches disk (no `logs/` dir, no stat)
   * and `record()` skips file appends — the diagnostics "off" state. The
   * bounded in-memory ring still populates so `dump()` and bug reports have
   * recent entries even in packaged builds (`diagnostics.mode: 'auto'`).
   * `filePath` still reports the would-be path. Default true.
   */
  enabled?: boolean
}

/** User-facing diagnostics on/off switch — see `resolveDiagnosticsConfig`. */
export type DiagnosticsMode = 'auto' | 'on' | 'off'

export interface DiagnosticsSettingsInput {
  mode: DiagnosticsMode
  consoleTee: boolean
}

export interface ResolvedDiagnosticsConfig {
  /** Master switch: JSONL sink, console tees, and renderer health probes. */
  enabled: boolean
  /** Only meaningful when `enabled` — blanket console.* mirroring on/off. */
  consoleTee: boolean
}

/**
 * `auto` enables diagnostics unless the build is packaged (on by default in
 * dev, off by default in production); `on`/`off` override that outright.
 * `consoleTee` can never be true while `enabled` is false — there is nothing
 * for it to gate once the master switch is off.
 */
export function resolveDiagnosticsConfig(
  settings: DiagnosticsSettingsInput,
  isPackaged: boolean
): ResolvedDiagnosticsConfig {
  const enabled = settings.mode === 'on' ? true : settings.mode === 'off' ? false : !isPackaged
  return { enabled, consoleTee: enabled && settings.consoleTee }
}

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024
export const DEFAULT_KEEP_ROTATED = 2
export const DEFAULT_RING_SIZE = 500
/** After this many consecutive write failures the sink goes quiet instead of retrying forever. */
const MAX_CONSECUTIVE_WRITE_FAILURES = 5

export type DiagRecordInput = Omit<DiagEntry, 'ts'> & { ts?: string }

export class DiagnosticsLog {
  readonly filePath: string
  private readonly maxBytes: number
  private readonly keepRotated: number
  private readonly ringSize: number
  private readonly enabled: boolean
  private readonly ring: DiagEntry[] = []
  private dropped = 0
  private bytes = 0
  private writeFailures = 0
  private fd: number | null = null

  constructor(opts: DiagnosticsLogOptions) {
    this.filePath = opts.filePath
    this.maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES
    this.keepRotated = opts.keepRotated ?? DEFAULT_KEEP_ROTATED
    this.ringSize = opts.ringSize ?? DEFAULT_RING_SIZE
    this.enabled = opts.enabled ?? true
    if (!this.enabled) return
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      this.bytes = fs.existsSync(this.filePath) ? fs.statSync(this.filePath).size : 0
    } catch {
      // the log directory isn't usable: disable disk writes (the ring keeps working); the logger can't log itself
      this.writeFailures = MAX_CONSECUTIVE_WRITE_FAILURES
    }
  }

  /** True while the sink is enabled and still writing to disk (the ring keeps working regardless). */
  get writable(): boolean {
    return this.enabled && this.writeFailures < MAX_CONSECUTIVE_WRITE_FAILURES
  }

  private bucketTokens = 500
  private bucketLastMs = 0
  private sinkDroppedCount = 0
  private headerProvider: (() => Record<string, unknown>) | null = null
  private inHeader = false

  setRotationHeader(provider: (() => Record<string, unknown>) | null): void {
    this.headerProvider = provider
  }

  get sinkDropped(): number {
    return this.sinkDroppedCount
  }

  get sizeBytes(): number {
    return this.bytes
  }

  private bucketPass(level: string): boolean {
    if (level === 'warn' || level === 'error') return true
    const now = Date.now()
    if (this.bucketLastMs === 0) this.bucketLastMs = now
    const elapsed = now - this.bucketLastMs
    if (elapsed > 0) {
      this.bucketTokens = Math.min(500, this.bucketTokens + (elapsed / 1000) * 10)
      this.bucketLastMs = now
    }
    if (this.bucketTokens >= 1) {
      this.bucketTokens -= 1
      return true
    }
    this.sinkDroppedCount++
    return false
  }

  record(input: DiagRecordInput): DiagEntry {
    if (!this.bucketPass(input.level)) {
      return {
        ts: input.ts ?? new Date().toISOString(),
        src: input.src,
        level: input.level,
        tag: input.tag,
        msg: truncateText(input.msg)
      }
    }
    const entry: DiagEntry = {
      ts: input.ts ?? new Date().toISOString(),
      src: input.src,
      level: input.level,
      tag: input.tag,
      msg: truncateText(input.msg),
      ...(input.data ? { data: compactData(input.data) } : {}),
      ...(typeof input.wc === 'number' ? { wc: input.wc } : {}),
      ...(typeof input.epoch === 'string' ? { epoch: input.epoch } : {}),
      ...(typeof input.hmr === 'number' ? { hmr: input.hmr } : {})
    }
    this.ring.push(entry)
    if (this.ring.length > this.ringSize) {
      const over = this.ring.length - this.ringSize
      this.dropped += over
      this.ring.splice(0, over)
    }
    this.append(entry)
    return entry
  }

  dump(limit?: number): DiagDump {
    const entries =
      typeof limit === 'number' && limit >= 0 ? this.ring.slice(-limit) : [...this.ring]
    return {
      entries,
      dropped: this.dropped,
      filePath: this.filePath,
      sinkDropped: this.sinkDroppedCount,
      bytes: this.bytes,
      writable: this.writable
    }
  }

  private writeRotationHeader(): void {
    if (!this.headerProvider || this.inHeader || !this.writable) return
    this.inHeader = true
    try {
      const header: DiagEntry = {
        ts: new Date().toISOString(),
        src: 'main',
        level: 'info',
        tag: 'startup',
        msg: 'diagnostics log rotated',
        data: compactData(this.headerProvider())
      }
      const line = `${JSON.stringify(header)}\n`
      this.fd ??= fs.openSync(this.filePath, 'a')
      fs.writeSync(this.fd, line)
      this.bytes += Buffer.byteLength(line)
      this.ring.push(header)
      if (this.ring.length > this.ringSize) {
        const over = this.ring.length - this.ringSize
        this.dropped += over
        this.ring.splice(0, over)
      }
    } catch {
      // header is best-effort; the token entry append proceeds without it
    } finally {
      this.inHeader = false
    }
  }

  private append(entry: DiagEntry): void {
    if (!this.writable) return
    let line: string
    try {
      line = `${JSON.stringify(entry)}\n`
    } catch {
      // an entry that can't be serialised (circular data) is dropped; the logger can't log itself
      return
    }
    const size = Buffer.byteLength(line)
    try {
      if (this.bytes + size > this.maxBytes) {
        try {
          this.rotate()
        } catch {
          // Windows refuses the rename while another process holds the log
          // without share-delete (a `Get-Content -Wait`, an AV scan). Retrying
          // the rename on every line used to shut the sink off within five
          // lines. Truncate instead: this generation is lost, but logging goes
          // on and the file stays under maxBytes.
          this.truncateAfterFailedRotate()
          if (!this.writable) return
        }
        this.writeRotationHeader()
      }
      // One descriptor held open across writes: appendFileSync opened and
      // closed the file per line (~100 µs vs ~3 µs on Windows).
      this.fd ??= fs.openSync(this.filePath, 'a')
      fs.writeSync(this.fd, line)
      this.bytes += size
      this.writeFailures = 0
    } catch {
      // the logger can't log its own failure: count it and close the fd; the sink goes quiet after repeats
      this.writeFailures += 1
      this.close()
    }
  }

  private truncateAfterFailedRotate(): void {
    this.close()
    try {
      fs.truncateSync(this.filePath, 0)
      this.bytes = 0
    } catch {
      // Neither rotate nor truncate: go quiet rather than grow without bound.
      this.writeFailures = MAX_CONSECUTIVE_WRITE_FAILURES
    }
  }

  /** Release the file handle. The next write reopens it. */
  close(): void {
    if (this.fd === null) return
    try {
      fs.closeSync(this.fd)
    } catch {
      // already gone
    }
    this.fd = null
  }

  /** `name.jsonl` → `name.1.jsonl` → … → `name.N.jsonl`, oldest dropped. */
  private rotate(): void {
    // An open descriptor follows the file through the rename, so without this
    // every later line would land in the rotated `name.1.jsonl`.
    this.close()
    if (this.keepRotated <= 0) {
      fs.rmSync(this.filePath, { force: true })
    } else {
      for (let n = this.keepRotated; n >= 1; n--) {
        const from = n === 1 ? this.filePath : rotatedPath(this.filePath, n - 1)
        const to = rotatedPath(this.filePath, n)
        fs.rmSync(to, { force: true })
        if (fs.existsSync(from)) fs.renameSync(from, to)
      }
    }
    this.bytes = 0
  }
}

export function rotatedPath(filePath: string, generation: number): string {
  const ext = path.extname(filePath)
  const base = ext ? filePath.slice(0, -ext.length) : filePath
  return `${base}.${generation}${ext}`
}
