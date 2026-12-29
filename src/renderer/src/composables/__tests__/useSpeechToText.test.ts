import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSpeechToText } from '../useSpeechToText'

let h: ApiMock

beforeEach(() => {
  h = setupHarness()
  h.api.onWhisperInstallProgress = vi.fn(() => () => {})
  h.api.speechEnsureWhisper = vi.fn(async () => ({ ok: true }))
  h.api.speechTranscribeAbort = vi.fn()
  void useSettingsStore().set('chat.speech.enabled', true)
  void useSettingsStore().set('chat.speech.stt.enabled', true)
  void useSettingsStore().set('chat.speech.stt.provider', 'whisper')
  vi.stubGlobal(
    'MediaRecorder',
    class {
      start = vi.fn()
      stop = vi.fn()
    }
  )
})
afterEach(() => {
  useSpeechToText().cancel()
  vi.unstubAllGlobals()
})

it('opens the microphone once when it is toggled again before it is ready', async () => {
  const stops: ReturnType<typeof vi.fn>[] = []
  const open: (() => void)[] = []
  const getUserMedia = vi.fn(
    () =>
      new Promise((resolve) => {
        const stop = vi.fn()
        stops.push(stop)
        open.push(() => resolve({ getTracks: () => [{ stop }] }))
      })
  )
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })

  const dictation = useSpeechToText()
  const toggles = [dictation.toggle(), dictation.toggle()]
  open.forEach((resolve) => resolve())
  await Promise.all(toggles)
  expect(dictation.state.status).toBe('recording')

  dictation.cancel()
  for (const stop of stops) expect(stop).toHaveBeenCalled()
  expect(getUserMedia).toHaveBeenCalledOnce()

  // A later start still works.
  const again = dictation.toggle()
  open.at(-1)!()
  await again
  expect(dictation.state.status).toBe('recording')
})

it('stays idle when it is cancelled before the microphone opens', async () => {
  const stop = vi.fn()
  let open = (): void => {}
  const getUserMedia = (): Promise<unknown> =>
    new Promise((resolve) => (open = () => resolve({ getTracks: () => [{ stop }] })))
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })

  const dictation = useSpeechToText()
  const toggled = dictation.toggle()
  dictation.cancel()
  open()
  await toggled
  expect(dictation.state.status).toBe('idle')
  expect(stop).toHaveBeenCalled()
})

it('stops listening and says why when Whisper cannot run', async () => {
  const stop = vi.fn()
  const getUserMedia = async (): Promise<unknown> => ({ getTracks: () => [{ stop }] })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  h.api.speechEnsureWhisper = vi.fn(async () => ({
    ok: false,
    error: { type: 'missing', message: 'whisper-cli is missing' }
  }))

  const dictation = useSpeechToText()
  await dictation.toggle()
  await vi.waitFor(() => expect(dictation.state.status).toBe('error'))
  expect(dictation.state.error).toBe('whisper-cli is missing')
  expect(stop).toHaveBeenCalled()
})
