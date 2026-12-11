// ---------------------------------------------------------------------------
// useSpeech — the single renderer seam routing TTS between providers
// ---------------------------------------------------------------------------
//
// `system` (Web Speech API) runs entirely here; `piper` round-trips to the
// main process for WAV bytes which we play via an HTMLAudioElement. A
// module-level reactive singleton tracks which message is speaking so message
// action bars can reflect Speak/Stop state across every composable instance.
// If a main-process engine fails to resolve (missing binary / espeak data) we
// transparently fall back to the system voice so the button is never dead.

import { reactive } from 'vue'
import { useSettingsStore } from '../stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'
import type { TtsProviderId } from '@shared/speech/types'

interface SpeechState {
  /** Message id currently speaking or synthesizing, or null when idle. */
  speakingId: string | null
  /** True while awaiting main-process synthesis (before playback starts). */
  busy: boolean
}

const state = reactive<SpeechState>({ speakingId: null, busy: false })

// Playback handles for the active main-process utterance (module-scoped so
// Stop works regardless of which component triggered Speak).
let currentAudio: HTMLAudioElement | null = null
let currentObjectUrl: string | null = null
let activeProvider: TtsProviderId | null = null
let activeIpcId: string | null = null

/**
 * Reduce assistant markdown to plain prose suitable for speech: drop fenced
 * code blocks entirely (read code only on explicit request), and strip inline
 * markup so the voice doesn't narrate backticks, asterisks, or link syntax.
 */
export function speakableText(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, ' code block omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_#>~]/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim()
}

export class SpeechCallError extends Error {
  type: string
  constructor(error: { type: string; message: string }) {
    super(error.message)
    this.name = 'SpeechCallError'
    this.type = error.type
  }
}

function releaseAudio(): void {
  if (currentAudio) {
    currentAudio.pause()
    currentAudio.src = ''
    currentAudio = null
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl)
    currentObjectUrl = null
  }
}

export interface UseSpeech {
  state: SpeechState
  isEnabled: () => boolean
  isSpeaking: (id?: string) => boolean
  speak: (text: string, id: string) => Promise<void>
  stop: () => void
  listVoices: () => Promise<
    Array<{ id: string; label: string; lang: string; localService?: boolean }>
  >
}

export function useSpeech(): UseSpeech {
  const settings = useSettingsStore()

  const ttsProvider = (): TtsProviderId => settings.get('chat.speech.tts.provider') as TtsProviderId
  const rate = (): number => settings.get('chat.speech.tts.rate') as number
  const voice = (): string => settings.get('chat.speech.tts.voice') as string

  function isEnabled(): boolean {
    return (
      (settings.get('chat.speech.enabled') as boolean) &&
      (settings.get('chat.speech.tts.enabled') as boolean)
    )
  }

  function isSpeaking(id?: string): boolean {
    return id ? state.speakingId === id : state.speakingId !== null
  }

  function clear(): void {
    state.speakingId = null
    state.busy = false
    activeProvider = null
    activeIpcId = null
  }

  /** Stop any current speech — cancels system synthesis and/or kills Piper. */
  function stop(): void {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel()
    }
    if (activeProvider === 'piper' && activeIpcId) {
      window.api.speechSynthesizeAbort(activeIpcId, 'piper')
    }
    releaseAudio()
    clear()
  }

  function speakViaSystem(text: string, id: string): void {
    const utter = new SpeechSynthesisUtterance(text)
    utter.rate = rate()
    const desired = voice()
    if (desired) {
      const match = window.speechSynthesis.getVoices().find((v) => v.name === desired)
      if (match) utter.voice = match
    }
    const finish = (): void => {
      if (state.speakingId === id) clear()
    }
    utter.onend = finish
    utter.onerror = finish
    activeProvider = 'system'
    state.speakingId = id
    window.speechSynthesis.speak(utter)
  }

  async function playBytes(audio: Uint8Array, id: string): Promise<void> {
    releaseAudio()
    const blob = new Blob([audio as BlobPart], { type: 'audio/wav' })
    const url = URL.createObjectURL(blob)
    const el = new Audio(url)
    currentAudio = el
    currentObjectUrl = url
    el.onended = (): void => {
      releaseAudio()
      if (state.speakingId === id) clear()
    }
    el.onerror = (): void => {
      releaseAudio()
      if (state.speakingId === id) clear()
    }
    await el.play()
  }

  /**
   * Speak `text`, tagging the utterance with `id` (the message id) for state.
   * Interrupts any in-progress speech first. Reports its own failures and
   * never rejects.
   */
  async function speak(text: string, id: string): Promise<void> {
    const trimmed = text.trim()
    if (!trimmed) return
    stop()

    const provider = ttsProvider()
    state.speakingId = id

    if (provider === 'system') {
      speakViaSystem(trimmed, id)
      return
    }

    // Main-process engine (Piper).
    activeProvider = provider
    activeIpcId = id
    state.busy = true
    try {
      const res = await window.api.speechSynthesize(id, provider, {
        text: trimmed,
        voice: voice() || undefined,
        rate: rate()
      })
      if (!res.ok) throw new SpeechCallError(res.error)
      // The user may have pressed Stop while we awaited synthesis.
      if (state.speakingId !== id) return
      await playBytes(res.result.audio, id)
    } catch (err) {
      // Engine couldn't resolve its binary/data — fall back to the system voice
      // so the action is never dead, rather than surfacing a hard failure.
      if (
        err instanceof SpeechCallError &&
        (err.type === 'BINARY_NOT_FOUND' || err.type === 'ESPEAK_DATA_MISSING')
      ) {
        if (state.speakingId === id) speakViaSystem(trimmed, id)
        return
      }
      if (state.speakingId === id) clear()
      notifyError({
        title: "Couldn't read the message aloud",
        error: err,
        description: `${errorMessage(err)}. Check the voice in Settings → Voice, or switch to the system voice.`
      })
    } finally {
      state.busy = false
    }
  }

  async function listVoices(): Promise<
    Array<{ id: string; label: string; lang: string; localService?: boolean }>
  > {
    if (ttsProvider() === 'system') {
      if (typeof window === 'undefined' || !window.speechSynthesis) return []
      return window.speechSynthesis.getVoices().map((v) => ({
        id: v.name,
        label: v.name,
        lang: v.lang,
        localService: v.localService
      }))
    }
    const res = await window.api.speechListVoices(ttsProvider())
    if (!res.ok) throw new SpeechCallError(res.error)
    return res.result.map((v) => ({ ...v, localService: true }))
  }

  return { state, isEnabled, isSpeaking, speak, stop, listVoices }
}
