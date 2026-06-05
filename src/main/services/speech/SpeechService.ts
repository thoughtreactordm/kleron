// ---------------------------------------------------------------------------
// SpeechService — main-process speech orchestration (TTS now, STT in Phase 2)
// ---------------------------------------------------------------------------
//
// Holds the provider registry and routes IPC requests to the right provider.
// The `system` provider is renderer-only and never reaches here. Temp audio
// files live under os.tmpdir()/allurbase-speech and are swept on startup,
// mirroring the screenshot-temp cleanup in main/index.ts.

import fs from 'fs'
import os from 'os'
import path from 'path'
import type {
  MainTtsProvider,
  SpeechVoice,
  SynthesizeOptions,
  SynthesizeResult,
  TtsProviderId
} from '../../../shared/speech/types'
import { SpeechError } from './errors'
import { PiperTtsProvider } from './providers/PiperTtsProvider'

const TEMP_DIR = path.join(os.tmpdir(), 'allurbase-speech')

export class SpeechService {
  private tts = new Map<TtsProviderId, MainTtsProvider>()

  constructor() {
    const piper = new PiperTtsProvider()
    this.tts.set(piper.id, piper)
  }

  /** Remove leftover temp audio from previous sessions. Call once on startup. */
  static sweepTempFiles(): void {
    fs.rm(TEMP_DIR, { recursive: true, force: true }, () => {})
  }

  private ttsProvider(id: TtsProviderId): MainTtsProvider {
    const provider = this.tts.get(id)
    if (!provider) {
      throw new SpeechError('UNKNOWN', `Unknown TTS provider '${id}'`)
    }
    return provider
  }

  async synthesize(
    id: string,
    providerId: TtsProviderId,
    opts: SynthesizeOptions
  ): Promise<SynthesizeResult> {
    return this.ttsProvider(providerId).synthesize(id, opts)
  }

  abortSynthesize(id: string, providerId: TtsProviderId): void {
    this.tts.get(providerId)?.abort(id)
  }

  async listTtsVoices(providerId: TtsProviderId): Promise<SpeechVoice[]> {
    return this.ttsProvider(providerId).listVoices()
  }
}

export const speechService = new SpeechService()
