// ---------------------------------------------------------------------------
// WhisperSttProvider — offline speech-to-text via the bundled whisper-cli
// ---------------------------------------------------------------------------
//
// The renderer records audio and converts it to 16 kHz mono WAV (Web Audio),
// so main only ever writes pre-formatted WAV bytes to a temp file and runs
// whisper-cli on it — zero native audio handling, identical across OSes.
//
//   transcribe(id, opts) → writes <tmp>/<id>.wav, runs whisper-cli with
//   `-otxt -of <base>`, reads <base>.txt, returns the text. Temp files are
//   always cleaned up. Each call is tracked by `id` so it can be aborted.

import { spawn, type ChildProcess } from '../../../platform/process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type {
  EnsureSttOptions,
  MainSttProvider,
  SttCapabilities,
  TranscribeOptions,
  TranscribeResult,
  WhisperInstallProgress
} from '../../../../shared/speech/types'
import { SpeechError } from '../errors'
import { WhisperModelInstaller } from '../WhisperModelInstaller'
import { getWhisperModel } from '../whisperModels'
import { resolveWhisperBinary } from '../whisperPaths'

const TEMP_DIR = path.join(os.tmpdir(), 'kleron-speech')
const DEFAULT_MODEL = 'base'

/** Cap whisper threads so transcription never starves the rest of the app. */
function threadCount(): number {
  return Math.max(1, Math.min(8, os.cpus().length - 1))
}

export class WhisperSttProvider implements MainSttProvider {
  readonly id = 'whisper' as const
  private procs = new Map<string, ChildProcess>()
  private installer = new WhisperModelInstaller()

  capabilities(): SttCapabilities {
    return { offline: true, streaming: false, languageSelect: true, runsIn: 'main' }
  }

  async ensureReady(
    opts: EnsureSttOptions,
    onProgress?: (p: WhisperInstallProgress) => void
  ): Promise<void> {
    // Surface a missing/invalid binary path early with a clear error.
    resolveWhisperBinary(opts.binaryPath)
    await this.installer.ensureModel(opts.model || DEFAULT_MODEL, {
      modelPath: opts.modelPath,
      onProgress
    })
  }

  async transcribe(id: string, opts: TranscribeOptions): Promise<TranscribeResult> {
    const binary = resolveWhisperBinary(opts.binaryPath)
    const modelId = opts.model || DEFAULT_MODEL
    // Idempotent gate — auto-installs on first dictation if not pre-downloaded.
    const modelPath = await this.installer.ensureModel(modelId, { modelPath: opts.modelPath })

    fs.mkdirSync(TEMP_DIR, { recursive: true })
    const base = path.join(TEMP_DIR, `stt-${id}-${process.hrtime.bigint()}`)
    const wavFile = `${base}.wav`
    const txtFile = `${base}.txt`
    await fs.promises.writeFile(wavFile, opts.wav)

    // English-only models reject `auto`/non-en languages; force 'en'.
    const spec = getWhisperModel(modelId)
    const language = spec?.englishOnly ? 'en' : opts.language || 'auto'

    const args = [
      '-m',
      modelPath,
      '-f',
      wavFile,
      '-l',
      language,
      '-otxt',
      '-of',
      base,
      '-t',
      String(threadCount()),
      '-np'
    ]

    try {
      await this.run(id, binary, args)
      const text = await fs.promises.readFile(txtFile, 'utf8').catch(() => '') // no transcript written: silence yields empty text
      return { text: text.trim() }
    } finally {
      this.procs.delete(id)
      fs.promises.rm(wavFile, { force: true }).catch(() => {
        // temp wav cleanup; a leftover file in the temp dir is harmless
      })
      fs.promises.rm(txtFile, { force: true }).catch(() => {
        // transcript may never have been written; cleanup only
      })
    }
  }

  abort(id: string): void {
    const proc = this.procs.get(id)
    if (proc) {
      proc.kill()
      this.procs.delete(id)
    }
  }

  /** Spawn whisper-cli, resolve on clean exit. */
  private run(id: string, binary: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      let proc: ChildProcess
      try {
        // cwd = binary dir so Windows resolves the sibling GGML DLLs.
        proc = spawn(binary, args, { cwd: path.dirname(binary) })
      } catch (e) {
        // surfaced: rejects with SpeechError SPAWN_FAILED
        reject(new SpeechError('SPAWN_FAILED', e instanceof Error ? e.message : String(e)))
        return
      }
      this.procs.set(id, proc)

      let stderr = ''
      proc.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString()
      })
      proc.on('error', (e) => {
        reject(new SpeechError('SPAWN_FAILED', e.message))
      })
      proc.on('close', (code, signal) => {
        if (signal) {
          reject(new SpeechError('ABORTED', `whisper aborted (${signal})`))
        } else if (code === 0) {
          resolve()
        } else {
          reject(
            new SpeechError('UNKNOWN', `whisper-cli exited with code ${code}: ${stderr.trim()}`)
          )
        }
      })
    })
  }
}
