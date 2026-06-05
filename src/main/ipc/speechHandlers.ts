import { ipcMain } from 'electron'
import type { SynthesizeOptions, TtsProviderId } from '../../shared/speech/types'
import { speechService } from '../services/speech/SpeechService'
import { errorToPayload } from '../services/speech/errors'

export function registerSpeechHandlers(): void {
  ipcMain.handle(
    'speech:synthesize',
    async (
      _e,
      { id, provider, opts }: { id: string; provider: TtsProviderId; opts: SynthesizeOptions }
    ) => {
      try {
        return { ok: true, result: await speechService.synthesize(id, provider, opts) }
      } catch (err) {
        return { ok: false, error: errorToPayload(err) }
      }
    }
  )

  ipcMain.on(
    'speech:synthesizeAbort',
    (_e, { id, provider }: { id: string; provider: TtsProviderId }) => {
      speechService.abortSynthesize(id, provider)
    }
  )

  ipcMain.handle('speech:listVoices', async (_e, { provider }: { provider: TtsProviderId }) => {
    try {
      return { ok: true, result: await speechService.listTtsVoices(provider) }
    } catch (err) {
      return { ok: false, error: errorToPayload(err) }
    }
  })
}
