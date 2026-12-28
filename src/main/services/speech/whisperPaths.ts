// Whisper path resolution, mirroring `piperPaths.ts`. The whisper-cli binary is bundled by
// `scripts/fetch-whisper.cjs`; GGML models live in userData whether dev or packaged. A
// user-provided `binaryPath` or `modelPath` always wins.

import { isWindows } from '@shared/platform'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { WhisperBinaryNotFoundError } from './errors'

export function resolveWhisperRoot(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'whisper')
    : path.join(app.getAppPath(), 'resources', 'whisper', `${process.platform}-${process.arch}`)
}

/**
 * Resolve + validate the whisper-cli executable. A user-provided `override`
 * (chat.speech.stt.binaryPath) takes precedence; otherwise fall back to the
 * bundled binary, self-healing the exec bit lost in extraResources extraction.
 */
export function resolveWhisperBinary(override?: string): string {
  // Explicit suffix, not resolveExecutable: this is a fixed bundled path checked
  // with existsSync, not a PATH lookup, and the bundle always ships `.exe`.
  const exe = isWindows() ? 'whisper-cli.exe' : 'whisper-cli'

  const candidate = override?.trim() ? override.trim() : path.join(resolveWhisperRoot(), exe)
  if (!fs.existsSync(candidate)) throw new WhisperBinaryNotFoundError(candidate)

  if (!isWindows()) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK)
    } catch {
      // binary lacks the exec bit (fresh extract): set it; a chmod failure throws
      fs.chmodSync(candidate, 0o755)
    }
  }
  return candidate
}

export function resolveModelDir(): string {
  return path.join(app.getPath('userData'), 'speech', 'whisper-models')
}

/**
 * A user-provided `override` (chat.speech.stt.modelPath) wins; otherwise the cached file named
 * `modelFile` in the model dir.
 */
export function resolveModelPath(modelFile: string, override?: string): string {
  if (override?.trim()) return override.trim()
  return path.join(resolveModelDir(), modelFile)
}
