// ---------------------------------------------------------------------------
// Speech error taxonomy — custom Error subclasses mapped to IPC `type` codes
// ---------------------------------------------------------------------------

import type { SpeechErrorPayload, SpeechErrorType } from '../../../shared/speech/types'

export class SpeechError extends Error {
  constructor(
    public readonly type: SpeechErrorType,
    message: string
  ) {
    super(message)
    this.name = 'SpeechError'
  }
}

export class PiperBinaryNotFoundError extends SpeechError {
  constructor(searched: string) {
    super('BINARY_NOT_FOUND', `Piper binary not found at ${searched}`)
    this.name = 'PiperBinaryNotFoundError'
  }
}

export class EspeakDataMissingError extends SpeechError {
  constructor(searched: string) {
    super(
      'ESPEAK_DATA_MISSING',
      `Piper espeak-ng-data directory not found at ${searched} — synthesis would produce broken audio`
    )
    this.name = 'EspeakDataMissingError'
  }
}

export class VoiceNotFoundError extends SpeechError {
  constructor(voice: string) {
    super('MODEL_NOT_FOUND', `Piper voice '${voice}' not found`)
    this.name = 'VoiceNotFoundError'
  }
}

export class WhisperBinaryNotFoundError extends SpeechError {
  constructor(searched: string) {
    super(
      'WHISPER_NOT_INSTALLED',
      `whisper-cli binary not found at ${searched} — set chat.speech.stt.binaryPath or reinstall`
    )
    this.name = 'WhisperBinaryNotFoundError'
  }
}

export class WhisperModelNotFoundError extends SpeechError {
  constructor(model: string) {
    super('MODEL_NOT_FOUND', `Unknown whisper model '${model}'`)
    this.name = 'WhisperModelNotFoundError'
  }
}

export class ModelDownloadError extends SpeechError {
  constructor(message: string) {
    super('DOWNLOAD_FAILED', message)
    this.name = 'ModelDownloadError'
  }
}

export class ModelChecksumMismatchError extends SpeechError {
  constructor(model: string, expected: string, got: string) {
    super(
      'CHECKSUM_MISMATCH',
      `Checksum mismatch for whisper model '${model}': expected ${expected}, got ${got}`
    )
    this.name = 'ModelChecksumMismatchError'
  }
}

/** Map any thrown value to the `{ type, message }` payload sent over IPC. */
export function errorToPayload(err: unknown): SpeechErrorPayload {
  if (err instanceof SpeechError) {
    return { type: err.type, message: err.message }
  }
  const message = err instanceof Error ? err.message : String(err)
  if (message.includes('ENOENT')) {
    return { type: 'SPAWN_FAILED', message }
  }
  return { type: 'UNKNOWN', message }
}
