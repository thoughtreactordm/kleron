import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, type ApiMock } from '@renderer/stores/__tests__/_harness'
import { useSettingsStore } from '@renderer/stores/settings'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('@renderer/utils/notifyError', () => ({ notifyError }))

import { useSpeech } from '../useSpeech'

describe('useSpeech with Piper', () => {
  let h: ApiMock
  let finish: Map<string, (res: unknown) => void>

  const aborted = { ok: false, error: { type: 'ABORTED', message: 'Piper aborted (SIGTERM)' } }

  beforeEach(() => {
    h = setupHarness()
    notifyError.mockClear()
    finish = new Map()
    h.api.speechSynthesizeAbort = vi.fn()
    h.api.speechSynthesize = vi.fn(
      (id: string) => new Promise((resolve) => finish.set(id, resolve as (res: unknown) => void))
    )
    void useSettingsStore().set('chat.speech.tts.provider', 'piper')
  })
  afterEach(() => useSpeech().stop())

  it('stays quiet when the user stops it before the audio is ready', async () => {
    const speech = useSpeech()
    const speaking = speech.speak('hello', 'a')
    speech.stop()
    finish.get('a')!(aborted)
    await speaking
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('leaves the next message busy when it interrupts one still synthesizing', async () => {
    const speech = useSpeech()
    const first = speech.speak('hello', 'a')
    void speech.speak('world', 'b')
    finish.get('a')!(aborted)
    await first
    expect(notifyError).not.toHaveBeenCalled()
    expect(speech.state).toEqual({ speakingId: 'b', busy: true })
  })

  it('still reports Piper dying on its own', async () => {
    const speech = useSpeech()
    const speaking = speech.speak('hello', 'a')
    finish.get('a')!({ ok: false, error: { type: 'ABORTED', message: 'Piper aborted (SIGSEGV)' } })
    await speaking
    expect(notifyError).toHaveBeenCalledOnce()
    expect(speech.state).toEqual({ speakingId: null, busy: false })
  })
})
