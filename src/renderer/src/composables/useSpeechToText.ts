// ---------------------------------------------------------------------------
// useSpeechToText — the single renderer seam for dictation (mic → transcript)
// ---------------------------------------------------------------------------
//
// `whisper` records audio, converts it to 16 kHz mono WAV here, and round-trips
// to the main process for offline transcription; the (large) model downloads on
// first use with streamed progress. `system` uses the browser SpeechRecognition
// API as an experimental fallback. A module-level reactive singleton tracks
// status so the prompt mic button and the command-palette entry stay in sync.
//
// Transcripts are delivered to a registered "sink" (Chat.vue inserts them into
// the prompt input — never auto-sent), so dictation can also be driven from the
// command palette against whichever chat prompt is active.

import { reactive } from 'vue'
import { useSettingsStore } from '../stores/settings'
import { useAudioRecorder, MicUnavailableError } from './useAudioRecorder'
import { blobToWav16k } from '../utils/wavEncoder'
import type { SttProviderId } from '@shared/speech/types'

export type DictationStatus = 'idle' | 'recording' | 'transcribing' | 'installing' | 'error'

interface SpeechToTextState {
  status: DictationStatus
  /** Last error message, surfaced on the mic button. */
  error: string | null
  /** Model-download progress while status === 'installing'. */
  install: { model: string; received: number; total: number; fraction: number } | null
}

const state = reactive<SpeechToTextState>({ status: 'idle', error: null, install: null })

// Where finished transcripts are delivered (the active chat prompt). Last
// registrant wins, mirroring how a single chat prompt is focused at a time.
let sink: ((text: string) => void) | null = null

// Progress subscription is lazily wired once and routed into module state. A
// progress event only fires when a real download happens, so it doubles as the
// signal to flip the UI into the 'installing' state.
let unsubscribeProgress: (() => void) | null = null
function ensureProgressSubscription(): void {
  if (unsubscribeProgress) return
  unsubscribeProgress = window.api.onWhisperInstallProgress((p) => {
    // Only surface install progress AFTER recording ends — flipping to
    // 'installing' mid-recording would mislead the UI and break stop() (which
    // only acts while status === 'recording'). A download that overlaps with
    // speaking just completes silently in the background.
    if (state.status === 'transcribing' || state.status === 'installing') {
      state.status = 'installing'
      state.install = { model: p.model, received: p.received, total: p.total, fraction: p.fraction }
    }
  })
}

let idCounter = 0
function nextId(): string {
  return `stt-${Date.now()}-${idCounter++}`
}

// Minimal structural types for the browser SpeechRecognition API (not in the
// default TS DOM lib). Only the members we touch are described.
interface MinimalRecognition {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error?: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}
type RecognitionCtor = new () => MinimalRecognition

// Active job state (module-scoped so stop/cancel reach it).
const recorder = useAudioRecorder()
let activeId: string | null = null
let ensurePromise: Promise<void> | null = null
let systemRecognition: MinimalRecognition | null = null

export class SpeechToTextError extends Error {
  type: string
  constructor(error: { type: string; message: string }) {
    super(error.message)
    this.name = 'SpeechToTextError'
    this.type = error.type
  }
}

export interface UseSpeechToText {
  state: SpeechToTextState
  isEnabled: () => boolean
  isActive: () => boolean
  registerSink: (fn: (text: string) => void) => () => void
  toggle: () => Promise<void>
  start: () => Promise<void>
  stop: () => Promise<void>
  cancel: () => void
  ensureModelInstalled: () => Promise<void>
}

export function useSpeechToText(): UseSpeechToText {
  const settings = useSettingsStore()

  const provider = (): SttProviderId => settings.get('chat.speech.stt.provider') as SttProviderId
  const model = (): string => settings.get('chat.speech.stt.model') as string
  const language = (): string => settings.get('chat.speech.stt.language') as string
  const optPath = (key: 'binaryPath' | 'modelPath'): string | undefined => {
    const v = settings.get(`chat.speech.stt.${key}`) as string
    return v ? v : undefined
  }

  function isEnabled(): boolean {
    return (
      (settings.get('chat.speech.enabled') as boolean) &&
      (settings.get('chat.speech.stt.enabled') as boolean)
    )
  }

  function isActive(): boolean {
    return (
      state.status === 'recording' ||
      state.status === 'transcribing' ||
      state.status === 'installing'
    )
  }

  function registerSink(fn: (text: string) => void): () => void {
    sink = fn
    return () => {
      if (sink === fn) sink = null
    }
  }

  function emit(text: string): void {
    const trimmed = text.trim()
    if (trimmed && sink) sink(trimmed)
  }

  function reset(): void {
    state.status = 'idle'
    state.install = null
    activeId = null
    ensurePromise = null
  }

  function fail(message: string): void {
    state.status = 'error'
    state.error = message
    state.install = null
    activeId = null
    ensurePromise = null
  }

  // ── whisper ──────────────────────────────────────────────────────────────
  async function startWhisper(): Promise<void> {
    ensureProgressSubscription()
    state.error = null
    await recorder.start()
    state.status = 'recording'
    activeId = nextId()
    // Kick the model download in the background so it overlaps with speaking;
    // awaited before transcription. Progress events flip status to 'installing'.
    ensurePromise = window.api
      .speechEnsureWhisper({
        model: model(),
        modelPath: optPath('modelPath'),
        binaryPath: optPath('binaryPath')
      })
      .then((res) => {
        if (!res.ok) throw new SpeechToTextError(res.error)
      })
  }

  async function stopWhisper(): Promise<void> {
    const id = activeId ?? nextId()
    let blob: Blob
    try {
      blob = await recorder.stop()
    } catch {
      reset()
      return
    }

    try {
      state.status = 'transcribing'
      const wav = await blobToWav16k(blob)
      if (wav.length === 0) {
        reset()
        return
      }

      // Ensure the model is ready (progress events may flip status to installing).
      if (ensurePromise) await ensurePromise

      state.status = 'transcribing'
      state.install = null
      const res = await window.api.speechTranscribe(id, 'whisper', {
        wav,
        language: language(),
        model: model(),
        binaryPath: optPath('binaryPath'),
        modelPath: optPath('modelPath')
      })
      if (!res.ok) throw new SpeechToTextError(res.error)
      emit(res.result.text)
      reset()
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err))
    }
  }

  // ── system (experimental browser SpeechRecognition) ──────────────────────
  function startSystem(): void {
    const w = window as unknown as {
      SpeechRecognition?: RecognitionCtor
      webkitSpeechRecognition?: RecognitionCtor
    }
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition
    if (!Ctor) {
      fail('System speech recognition is not available; switch the STT engine to Whisper')
      return
    }
    const rec = new Ctor()
    const lang = language()
    if (lang && lang !== 'auto') rec.lang = lang
    rec.interimResults = false
    rec.continuous = false
    rec.onresult = (e): void => {
      let text = ''
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript
      emit(text)
    }
    rec.onerror = (e): void => fail(e.error || 'Recognition error')
    rec.onend = (): void => {
      if (state.status === 'recording') reset()
      systemRecognition = null
    }
    systemRecognition = rec
    state.error = null
    state.status = 'recording'
    rec.start()
  }

  // ── public ───────────────────────────────────────────────────────────────
  async function start(): Promise<void> {
    if (!isEnabled() || isActive()) return
    try {
      if (provider() === 'system') startSystem()
      else await startWhisper()
    } catch (err) {
      if (err instanceof MicUnavailableError) fail('Microphone unavailable — check OS permissions')
      else fail(err instanceof Error ? err.message : String(err))
    }
  }

  async function stop(): Promise<void> {
    if (state.status !== 'recording') return
    if (provider() === 'system') {
      systemRecognition?.stop()
      return
    }
    await stopWhisper()
  }

  async function toggle(): Promise<void> {
    if (state.status === 'recording') await stop()
    else if (state.status === 'idle' || state.status === 'error') await start()
  }

  function cancel(): void {
    if (provider() === 'system') systemRecognition?.abort()
    else {
      recorder.cancel()
      if (activeId) window.api.speechTranscribeAbort(activeId, 'whisper')
    }
    reset()
  }

  /** Download the selected model (no recording) — for the Settings button. */
  async function ensureModelInstalled(): Promise<void> {
    if (provider() !== 'whisper') return
    ensureProgressSubscription()
    state.error = null
    state.status = 'installing'
    state.install = { model: model(), received: 0, total: 0, fraction: -1 }
    try {
      const res = await window.api.speechEnsureWhisper({
        model: model(),
        modelPath: optPath('modelPath'),
        binaryPath: optPath('binaryPath')
      })
      if (!res.ok) throw new SpeechToTextError(res.error)
      reset()
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err))
      throw err
    }
  }

  return {
    state,
    isEnabled,
    isActive,
    registerSink,
    toggle,
    start,
    stop,
    cancel,
    ensureModelInstalled
  }
}
