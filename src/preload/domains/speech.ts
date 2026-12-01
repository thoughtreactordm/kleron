import { invokeIpc, sendIpc, onIpc } from '../ipc'
import type {
  EnsureSttOptions,
  SttProviderId as SpeechSttProvider,
  TranscribeOptions,
  TtsProviderId as SpeechTtsProvider,
  WhisperInstallProgress
} from '@shared/speech/types'

export const speechApi = {
  // Speech IPC (SPEECH-P1) — main-process providers only (system runs renderer-side)
  speechSynthesize: (
    id: string,
    provider: SpeechTtsProvider,
    opts: { text: string; voice?: string; rate?: number }
  ) => invokeIpc('speech:synthesize', { id, provider, opts }),
  speechSynthesizeAbort: (id: string, provider: SpeechTtsProvider) =>
    sendIpc('speech:synthesizeAbort', { id, provider }),
  speechListVoices: (provider: SpeechTtsProvider) => invokeIpc('speech:listVoices', { provider }),
  speechTranscribe: (id: string, provider: SpeechSttProvider, opts: TranscribeOptions) =>
    invokeIpc('speech:transcribe', { id, provider, opts }),
  speechTranscribeAbort: (id: string, provider: SpeechSttProvider) =>
    sendIpc('speech:transcribeAbort', { id, provider }),
  speechEnsureWhisper: (opts: EnsureSttOptions) => invokeIpc('speech:ensureWhisper', { opts }),
  onWhisperInstallProgress: (callback: (payload: WhisperInstallProgress) => void): (() => void) =>
    onIpc('speech:whisperInstallProgress', callback)
}
