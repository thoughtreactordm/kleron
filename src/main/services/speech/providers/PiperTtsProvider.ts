// ---------------------------------------------------------------------------
// PiperTtsProvider — offline neural TTS via the bundled Piper binary
// ---------------------------------------------------------------------------
//
// Spawns Piper, feeds text on stdin, writes a WAV to a temp file (preferred
// over stdout — Windows binary-stdout is a footgun), reads the bytes back, and
// deletes the temp file. Each call is tracked by `id` so it can be aborted.

import { spawn, type ChildProcess } from '../../../platform/process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type {
  MainTtsProvider,
  SpeechVoice,
  SynthesizeOptions,
  SynthesizeResult,
  TtsCapabilities
} from '../../../../shared/speech/types'
import { SpeechError } from '../errors'
import {
  listInstalledVoices,
  piperLibraryEnv,
  resolveEspeakDataDir,
  resolvePiperBinary,
  resolveVoice
} from '../piperPaths'

const TEMP_DIR = path.join(os.tmpdir(), 'kleron-speech')

/** Map a normalized 0.5–2.0 rate to Piper's inverse length_scale (higher = slower). */
function rateToLengthScale(rate: number | undefined): number {
  const clamped = Math.min(2, Math.max(0.5, rate ?? 1))
  return 1 / clamped
}

export class PiperTtsProvider implements MainTtsProvider {
  readonly id = 'piper' as const
  private procs = new Map<string, ChildProcess>()

  capabilities(): TtsCapabilities {
    return { offline: true, voices: true, rateControl: true, runsIn: 'main' }
  }

  async listVoices(): Promise<SpeechVoice[]> {
    return listInstalledVoices()
  }

  async synthesize(id: string, opts: SynthesizeOptions): Promise<SynthesizeResult> {
    const binary = resolvePiperBinary()
    const espeakData = resolveEspeakDataDir()
    const voice = resolveVoice(opts.voice ?? '')

    fs.mkdirSync(TEMP_DIR, { recursive: true })
    const outFile = path.join(TEMP_DIR, `tts-${id}-${process.hrtime.bigint()}.wav`)

    const args = [
      '--model',
      voice.onnx,
      '--config',
      voice.config,
      '--espeak_data',
      espeakData,
      '--length_scale',
      String(rateToLengthScale(opts.rate)),
      '--output_file',
      outFile
    ]

    try {
      await this.run(id, binary, args, opts.text)
      const audio = await fs.promises.readFile(outFile)
      return { audio: new Uint8Array(audio), mime: 'audio/wav' }
    } finally {
      this.procs.delete(id)
      fs.promises.rm(outFile, { force: true }).catch(() => {
        // temp wav cleanup; a leftover file in the temp dir is harmless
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

  /** Spawn Piper, write `text` to stdin, resolve on clean exit. */
  private run(id: string, binary: string, args: string[], text: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let proc: ChildProcess
      try {
        proc = spawn(binary, args, {
          cwd: path.dirname(binary),
          env: { ...process.env, ...piperLibraryEnv() }
        })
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
          reject(new SpeechError('ABORTED', `Piper aborted (${signal})`))
        } else if (code === 0) {
          resolve()
        } else {
          reject(new SpeechError('UNKNOWN', `Piper exited with code ${code}: ${stderr.trim()}`))
        }
      })

      proc.stdin?.on('error', () => {
        /* stdin can close early if piper exits; surfaced via close handler */
      })
      proc.stdin?.end(text)
    })
  }
}
