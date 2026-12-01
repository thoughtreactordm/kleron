import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { emitAppEvent, onAppEvent } from '../appEvents'

describe('appEvents', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('delivers the payload to every listener, synchronously up to their first await', () => {
    const a = vi.fn()
    const b = vi.fn()
    onAppEvent('layout:open-panel', a)
    onAppEvent('layout:open-panel', b)
    void emitAppEvent('layout:open-panel', { panelId: 'git' })
    expect(a).toHaveBeenCalledWith({ panelId: 'git' })
    expect(b).toHaveBeenCalledWith({ panelId: 'git' })
  })

  it('stops delivering after unsubscribe', async () => {
    const a = vi.fn()
    const off = onAppEvent('layout:open-panel', a)
    off()
    await emitAppEvent('layout:open-panel', { panelId: 'git' })
    expect(a).not.toHaveBeenCalled()
  })

  it('keeps listeners per Pinia, so a fresh Pinia never hears old stores', async () => {
    const old = vi.fn()
    onAppEvent('worktree:conversation-unbound', old)
    setActivePinia(createPinia())
    await emitAppEvent('worktree:conversation-unbound', { convId: 'c1' })
    expect(old).not.toHaveBeenCalled()
  })

  it('awaits async listeners and rejects with a failure after all listeners ran', async () => {
    const order: string[] = []
    onAppEvent('chat:conversation-deleted', async () => {
      await Promise.resolve()
      order.push('slow')
    })
    onAppEvent('chat:conversation-deleted', () => {
      throw new Error('boom')
    })
    onAppEvent('chat:conversation-deleted', () => {
      order.push('after')
    })
    await expect(emitAppEvent('chat:conversation-deleted', { convId: 'c1' })).rejects.toThrow(
      'boom'
    )
    expect(order).toEqual(['after', 'slow'])
  })
})
