import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '../settings'
import { notifyError } from '@renderer/utils/notifyError'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

// WS26-2: set() owns its failure report, so the ~300 callers that `void` it or
// bind it to a v-model setter never drop a rejection.

const settingsSet = vi.fn()

describe('settings store — set()', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.stubGlobal('window', { api: { settingsSet } })
    settingsSet.mockReset()
    vi.mocked(notifyError).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('resolves true when the write lands', async () => {
    settingsSet.mockResolvedValue(undefined)
    const store = useSettingsStore()
    await expect(store.set('editor.wordWrap', 'on')).resolves.toBe(true)
    expect(store.get('editor.wordWrap')).toBe('on')
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('reverts, toasts and resolves false when the write fails', async () => {
    settingsSet.mockRejectedValue(new Error('EACCES'))
    const store = useSettingsStore()
    const before = store.get('editor.wordWrap')
    await expect(store.set('editor.wordWrap', before === 'on' ? 'off' : 'on')).resolves.toBe(false)
    expect(store.get('editor.wordWrap')).toBe(before)
    expect(notifyError).toHaveBeenCalledOnce()
  })

  it('uses the caller’s title when given', async () => {
    settingsSet.mockRejectedValue(new Error('EACCES'))
    const store = useSettingsStore()
    await store.set('editor.wordWrap', 'on', { errorTitle: "Couldn't toggle word wrap" })
    expect(vi.mocked(notifyError).mock.calls[0][0].title).toBe("Couldn't toggle word wrap")
  })

  it('reports a failed debounced burst once and resolves every waiter false', async () => {
    vi.useFakeTimers()
    settingsSet.mockRejectedValue(new Error('EACCES'))
    const store = useSettingsStore()
    const first = store.set('editor.wordWrap', 'on', { debounceMs: 100 })
    const second = store.set('editor.wordWrap', 'off', { debounceMs: 100 })
    await vi.advanceTimersByTimeAsync(100)
    await expect(Promise.all([first, second])).resolves.toEqual([false, false])
    expect(settingsSet).toHaveBeenCalledOnce()
    expect(notifyError).toHaveBeenCalledOnce()
  })
})
