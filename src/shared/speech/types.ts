// Shared speech shapes. The `system` provider runs in the renderer (Web Speech API, no IPC);
// `piper` and `whisper` run native binaries in main, reached over IPC. The `useSpeech` composable
// is the only seam that routes between them.

/** Text-to-speech provider id. `openai` reserved for a future cloud provider. */
export type TtsProviderId = 'system' | 'piper'

/** Speech-to-text provider id. `openai` reserved for a future cloud provider. */
export type SttProviderId = 'system' | 'whisper'

export interface TtsCapabilities {
  /** Works without network. */
  offline: boolean
  /** Can enumerate selectable voices. */
  voices: boolean
  /** Honors a playback-rate setting. */
  rateControl: boolean
  /** Where the provider executes. */
  runsIn: 'renderer' | 'main'
}

export interface SttCapabilities {
  offline: boolean
  /** Emits partial/interim transcripts (system=yes, whisper=batch-only for now). */
  streaming: boolean
  languageSelect: boolean
  runsIn: 'renderer' | 'main'
}

export interface SpeechVoice {
  /** Provider-native voice id (e.g. a Piper model filename stem). */
  id: string
  /** Human-facing label. */
  label: string
  /** BCP-47 language tag when known. */
  lang: string
}

export interface SynthesizeOptions {
  text: string
  /** Provider-native voice id; empty/undefined → provider default. */
  voice?: string
  /** Normalized 0.5–2.0 playback rate; providers map to their own scale. */
  rate?: number
}

/** Result of a main-process synthesis: raw WAV bytes the renderer can play. */
export interface SynthesizeResult {
  /** 16-bit PCM WAV bytes. */
  audio: Uint8Array
  mime: 'audio/wav'
}

export interface TranscribeOptions {
  /** 16 kHz mono WAV bytes, already converted in the renderer. */
  wav: Uint8Array
  /** `auto` or a BCP-47 / ISO language code. */
  language?: string
  /** Provider-native model id (e.g. `base`, `small.en`). */
  model?: string
  /** Escape hatch: user-provided whisper-cli path, bypassing the bundled one. */
  binaryPath?: string
  /** Escape hatch: user-provided model file path, bypassing on-demand download. */
  modelPath?: string
}

/** Options for ensuring the STT model is installed (main-process only). */
export interface EnsureSttOptions {
  /** Model id to ensure (e.g. `base`). */
  model: string
  /** Escape hatch: user-provided model file path (skips download). */
  modelPath?: string
  /** Escape hatch: user-provided whisper-cli path. */
  binaryPath?: string
}

/** Download-progress payload streamed to the renderer during model install. */
export interface WhisperInstallProgress {
  model: string
  received: number
  total: number
  /** 0–1, or -1 when total is unknown. */
  fraction: number
}

export interface TranscribeResult {
  text: string
}

/** Stable error `type` codes surfaced through IPC payloads. */
export type SpeechErrorType =
  | 'BINARY_NOT_FOUND'
  | 'ESPEAK_DATA_MISSING'
  | 'MODEL_NOT_FOUND'
  | 'WHISPER_NOT_INSTALLED'
  | 'MIC_UNAVAILABLE'
  | 'UNSUPPORTED_FORMAT'
  | 'SPAWN_FAILED'
  | 'DOWNLOAD_FAILED'
  | 'CHECKSUM_MISMATCH'
  | 'ABORTED'
  | 'UNKNOWN'

export interface SpeechErrorPayload {
  type: SpeechErrorType
  message: string
}

// The `system` provider has no main-side object: it lives entirely in the renderer composable.
// These interfaces describe the IPC-backed providers.

export interface MainTtsProvider {
  readonly id: TtsProviderId
  capabilities(): TtsCapabilities
  listVoices(): Promise<SpeechVoice[]>
  /** `id` ties the spawned process to an abort handle. */
  synthesize(id: string, opts: SynthesizeOptions): Promise<SynthesizeResult>
  abort(id: string): void
}

export interface MainSttProvider {
  readonly id: SttProviderId
  capabilities(): SttCapabilities
  /**
   * Ensure binary + selected model are present (downloading the model if
   * needed). `onProgress` is a main-process callback the IPC handler wires to
   * the renderer; it is not part of the serializable IPC payload.
   */
  ensureReady(
    opts: EnsureSttOptions,
    onProgress?: (p: WhisperInstallProgress) => void
  ): Promise<void>
  transcribe(id: string, opts: TranscribeOptions): Promise<TranscribeResult>
  abort(id: string): void
}
