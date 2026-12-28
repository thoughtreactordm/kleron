// Downloads the GGML model on first use into `userData/speech/whisper-models`, from Hugging Face.
// Writes to a .part file, verifies SHA256, then renames into place, so a crash never leaves a
// corrupt model. Concurrent calls share one download; a user `modelPath` skips it.

import crypto from 'crypto'
import fs from 'fs'
import https from 'https'
import { throttleProgress } from '../../util/throttleProgress'
import { ModelChecksumMismatchError, ModelDownloadError, WhisperModelNotFoundError } from './errors'
import { resolveModelDir, resolveModelPath } from './whisperPaths'
import { getWhisperModel, whisperModelUrl, type WhisperModelSpec } from './whisperModels'

export interface InstallProgress {
  model: string
  received: number
  /** Total bytes (Content-Length), or 0 if unknown. */
  total: number
  /** 0–1, or -1 when total is unknown. */
  fraction: number
}

export type ProgressFn = (p: InstallProgress) => void

export class WhisperModelInstaller {
  /** In-flight downloads keyed by model id, so concurrent callers coalesce. */
  private inflight = new Map<string, Promise<string>>()

  /** True when the model file already exists and matches its SHA256 pin. */
  async isInstalled(id: string, modelPath?: string): Promise<boolean> {
    const spec = getWhisperModel(id)
    if (!spec) return false
    const target = resolveModelPath(spec.file, modelPath)
    if (!fs.existsSync(target)) return false
    // A user-provided modelPath is trusted as-is (not our managed download).
    if (modelPath?.trim()) return true
    return (await sha256File(target)) === spec.sha256
  }

  /**
   * Ensure the model is present and valid, returning its absolute path.
   * Downloads (with progress) only when missing or checksum-invalid.
   */
  async ensureModel(
    id: string,
    opts: { modelPath?: string; onProgress?: ProgressFn } = {}
  ): Promise<string> {
    const spec = getWhisperModel(id)
    if (!spec) throw new WhisperModelNotFoundError(id)

    if (opts.modelPath?.trim()) {
      const p = opts.modelPath.trim()
      if (!fs.existsSync(p)) {
        throw new ModelDownloadError(`Configured model path does not exist: ${p}`)
      }
      return p
    }

    const target = resolveModelPath(spec.file)
    if (fs.existsSync(target) && (await sha256File(target)) === spec.sha256) {
      return target
    }

    const existing = this.inflight.get(id)
    if (existing) return existing

    const job = this.download(spec, target, opts.onProgress).finally(() => {
      this.inflight.delete(id)
    })
    this.inflight.set(id, job)
    return job
  }

  private async download(
    spec: WhisperModelSpec,
    target: string,
    onProgress?: ProgressFn
  ): Promise<string> {
    fs.mkdirSync(resolveModelDir(), { recursive: true })
    const part = `${target}.${crypto.randomBytes(6).toString('hex')}.part`

    try {
      // fetchToFile reports per network chunk — throttle before it hits IPC.
      const progress = throttleProgress<InstallProgress>((p) => onProgress?.(p))
      await fetchToFile(whisperModelUrl(spec), part, (received, total) => {
        progress.push({
          model: spec.id,
          received,
          total,
          fraction: total > 0 ? received / total : -1
        })
      })
      progress.flush()

      const digest = await sha256File(part)
      if (digest !== spec.sha256) {
        throw new ModelChecksumMismatchError(spec.id, spec.sha256, digest)
      }

      // Atomic publish: rename is atomic within the same filesystem.
      await fs.promises.rename(part, target)
      return target
    } catch (err) {
      await fs.promises.rm(part, { force: true }).catch(() => {
        // partial download cleanup; the original error is rethrown below
      })
      if (err instanceof ModelChecksumMismatchError) throw err
      throw new ModelDownloadError(
        `Failed to download whisper model '${spec.id}': ${err instanceof Error ? err.message : String(err)}`
      )
    }
  }
}

function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(file)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

function fetchToFile(
  url: string,
  dest: string,
  onProgress: (received: number, total: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const get = (u: string, redirects: number): void => {
      if (redirects > 10) {
        reject(new Error(`Too many redirects for ${u}`))
        return
      }
      https
        .get(u, { headers: { 'User-Agent': 'kleron' } }, (res) => {
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location
          ) {
            res.resume()
            get(new URL(res.headers.location, u).toString(), redirects + 1)
            return
          }
          if (res.statusCode !== 200) {
            res.resume()
            reject(new Error(`HTTP ${res.statusCode}`))
            return
          }

          const total = Number(res.headers['content-length'] ?? 0)
          let received = 0
          const file = fs.createWriteStream(dest)
          res.on('data', (chunk: Buffer) => {
            received += chunk.length
            onProgress(received, total)
          })
          res.pipe(file)
          file.on('finish', () => file.close(() => resolve()))
          file.on('error', reject)
          res.on('error', reject)
        })
        .on('error', reject)
    }
    get(url, 0)
  })
}
