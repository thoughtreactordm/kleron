import type {
  EnsureSttOptions,
  SttProviderId,
  SynthesizeOptions,
  TranscribeOptions,
  TtsProviderId
} from '../../shared/speech/types'
import { speechService } from '../services/speech/SpeechService'
import { errorToPayload } from '../services/speech/errors'
import { handleIpc, onIpcMessage } from './typedIpc'

export function registerSpeechHandlers(): void {
  handleIpc(
    'speech:synthesize',
    async (
      _e,
      { id, provider, opts }: { id: string; provider: TtsProviderId; opts: SynthesizeOptions }
    ) => {
      try {
        return { ok: true, result: await speechService.synthesize(id, provider, opts) }
      } catch (err) {
        // surfaced: returned to the renderer as ok:false with an error payload
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  onIpcMessage(
    'speech:synthesizeAbort',
    (_e, { id, provider }: { id: string; provider: TtsProviderId }) => {
      speechService.abortSynthesize(id, provider)
    }
  )

  handleIpc('speech:listVoices', async (_e, { provider }: { provider: TtsProviderId }) => {
    try {
      return { ok: true, result: await speechService.listTtsVoices(provider) }
    } catch (err) {
      // surfaced: returned to the renderer as ok:false with an error payload
      return { ok: false, error: errorToPayload(err) }
    }
  })

  // ── STT (SPEECH-P2) ────────────────────────────────────────────────────────
  handleIpc(
    'speech:transcribe',
    async (
      _e,
      { id, provider, opts }: { id: string; provider: SttProviderId; opts: TranscribeOptions }
    ) => {
      try {
        return { ok: true, result: await speechService.transcribe(id, provider, opts) }
      } catch (err) {
        // surfaced: returned to the renderer as ok:false with an error payload
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  onIpcMessage(
    'speech:transcribeAbort',
    (_e, { id, provider }: { id: string; provider: SttProviderId }) => {
      speechService.abortTranscribe(id, provider)
    }
  )

  // Download (if needed) the selected whisper model, streaming progress back to
  // the requesting renderer via `speech:whisperInstallProgress`.
  handleIpc('speech:ensureWhisper', async (e, { opts }: { opts: EnsureSttOptions }) => {
    try {
      await speechService.ensureWhisper(opts, (p) => {
        if (!e.sender.isDestroyed()) e.sender.send('speech:whisperInstallProgress', p)
      })
      return { ok: true }
    } catch (err) {
      // surfaced: returned to the renderer as ok:false with an error payload
      return { ok: false, error: errorToPayload(err) }
    }
  })
}
