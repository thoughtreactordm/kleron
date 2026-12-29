import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '../settings'
import { notifyError } from '@renderer/utils/notifyError'
import { toPlain } from '@renderer/utils/plainCopy'
import { newRoutingProfile } from '@shared/delegate/route'

vi.mock('@renderer/utils/notifyError', () => ({ notifyError: vi.fn() }))

// set() owns its failure report, so the ~300 callers that `void` it or bind it to a v-model setter
// never drop a rejection.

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

  it('writes routing profiles as they are, and a copied profile shares nothing', async () => {
    settingsSet.mockResolvedValue(undefined)
    const store = useSettingsStore()
    const key = 'agents.delegator.router.profiles'
    const first = { ...newRoutingProfile('Default'), confidenceThreshold: 0.6 }
    first.ladder.cheap = ['claude:haiku']
    await store.set(key, { default: first })

    const held = store.get(key).default!
    const copy = { ...toPlain(held), name: 'Default copy' }
    await store.set(key, { default: held, second: copy })
    const [, sent] = structuredClone(settingsSet.mock.lastCall!)
    expect(sent).toStrictEqual(JSON.parse(JSON.stringify({ default: held, second: copy })))
    expect(toPlain(held.ladder)).toStrictEqual(JSON.parse(JSON.stringify(held.ladder)))
    expect(copy.ladder.cheap).not.toBe(held.ladder.cheap)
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

  it('unwraps nested Vue reactive proxies before IPC structured cloning', async () => {
    settingsSet.mockImplementation(async (_key: string, value: unknown): Promise<void> => {
      structuredClone(value)
    })
    const store = useSettingsStore()
    await store.set('theme.overrides', {
      'color.primary': { mode: 'seed', seed: '#3b82f6' }
    })
    await expect(
      store.set('theme.overrides', {
        ...store.get('theme.overrides'),
        'shape.panelGap': '6px'
      })
    ).resolves.toBe(true)
    expect(notifyError).not.toHaveBeenCalled()
    expect(settingsSet).toHaveBeenNthCalledWith(2, 'theme.overrides', {
      'color.primary': { mode: 'seed', seed: '#3b82f6' },
      'shape.panelGap': '6px'
    })
  })

  it('unwraps nested Vue reactive proxies on debounced writes', async () => {
    vi.useFakeTimers()
    settingsSet.mockImplementation(async (_key: string, value: unknown): Promise<void> => {
      structuredClone(value)
    })
    const store = useSettingsStore()
    store._applyChanged({
      'theme.overrides': { 'color.primary': { mode: 'palette', palette: 'indigo' } }
    })
    const saved = store.set(
      'theme.overrides',
      { ...store.get('theme.overrides'), 'shape.panelGap': '6px' },
      { debounceMs: 100 }
    )
    await vi.advanceTimersByTimeAsync(100)
    await expect(saved).resolves.toBe(true)
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('reverts an object setting when a debounced write fails', async () => {
    vi.useFakeTimers()
    settingsSet.mockRejectedValue(new Error('EACCES'))
    const store = useSettingsStore()
    store._applyChanged({ 'theme.overrides': { 'shape.panelGap': '8px' } })
    const saved = store.set('theme.overrides', { 'shape.panelGap': '6px' }, { debounceMs: 100 })
    await vi.advanceTimersByTimeAsync(100)
    await expect(saved).resolves.toBe(false)
    expect(store.get('theme.overrides')).toEqual({ 'shape.panelGap': '8px' })
  })

  it('preserves the caller errorTitle when clicking Retry', async () => {
    settingsSet.mockRejectedValue(new Error('EACCES'))
    const store = useSettingsStore()
    await store.set(
      'theme.overrides',
      { 'shape.panelGap': '6px' },
      { errorTitle: "Couldn't set panel spacing to Snug" }
    )
    const firstToast = vi.mocked(notifyError).mock.calls[0][0]
    const retry = firstToast.actions?.find((a) => a.label === 'Retry')
    expect(retry).toBeDefined()
    retry?.onClick()
    await vi.waitFor(() => expect(notifyError).toHaveBeenCalledTimes(2))
    expect(vi.mocked(notifyError).mock.calls[1][0].title).toBe("Couldn't set panel spacing to Snug")
  })
})
