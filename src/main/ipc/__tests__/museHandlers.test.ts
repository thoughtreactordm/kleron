// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  installed: true,
  loadMuseCatalog: vi.fn(),
  cachedMuseCatalog: vi.fn(() => null as unknown)
}))

vi.mock('electron', () => ({
  app: { getVersion: () => '9.9.9' },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
vi.mock('../../adapters/muse/museCatalog', () => ({
  loadMuseCatalog: h.loadMuseCatalog,
  cachedMuseCatalog: h.cachedMuseCatalog,
  museInstalled: () => h.installed
}))

import { registerMuseHandlers } from '../museHandlers'

describe('registerMuseHandlers', () => {
  beforeEach(() => {
    h.handlers.clear()
    h.loadMuseCatalog.mockReset()
    h.cachedMuseCatalog.mockReset().mockReturnValue(null)
    h.installed = true
    registerMuseHandlers()
  })

  const list = async (): Promise<{
    models: Array<{ key: string; displayName: string }>
    health: { state: string; reason?: string; detail?: string }
    modes?: string[]
  }> => (await h.handlers.get('muse:listModels')!()) as never

  it('lists the models a muse acp session offers, with its modes', async () => {
    h.loadMuseCatalog.mockResolvedValue({
      models: [
        { id: 'muse-ember-1.1', name: 'muse-ember-1.1' },
        { id: 'muse-spark-1.3', name: 'Spark 1.3' }
      ],
      modes: ['onRequest', 'allowAll']
    })
    const res = await list()
    expect(res.models).toEqual([
      { key: 'muse-ember-1.1', displayName: 'muse-ember-1.1' },
      { key: 'muse-spark-1.3', displayName: 'Spark 1.3' }
    ])
    expect(res.health.state).toBe('ok')
    expect(res.modes).toEqual(['onRequest', 'allowAll'])
    expect(h.loadMuseCatalog).toHaveBeenCalledWith(expect.any(String), '9.9.9')
    expect(h.handlers.get('muse:isInstalled')!()).toBe(true)
  })

  it('serves the cached catalog without starting a session when not forced', async () => {
    h.cachedMuseCatalog.mockReturnValue({
      models: [{ id: 'muse-ember-1.1', name: 'muse-ember-1.1' }],
      modes: ['onRequest']
    })
    const res = await list()
    expect(res.models).toHaveLength(1)
    expect(h.loadMuseCatalog).not.toHaveBeenCalled()
  })

  it('reports not-installed without probing a session', async () => {
    h.installed = false
    const res = await list()
    expect(res.health).toMatchObject({ reason: 'not-installed', retryable: false })
    expect(res.health.detail).toMatch(/not.*found|Install Muse/)
    expect(h.loadMuseCatalog).not.toHaveBeenCalled()
    expect(h.handlers.get('muse:isInstalled')!()).toBe(false)
  })

  it('reports a sign-in failure as not-signed-in', async () => {
    const { MuseStartError } = await import('../../adapters/muse/museAcp')
    h.loadMuseCatalog.mockRejectedValue(
      new MuseStartError('Muse is signed out. Run `muse login`, then retry.', 'auth')
    )
    const res = await list()
    expect(res.health).toMatchObject({ reason: 'not-signed-in' })
    expect(res.health.detail).toMatch(/muse login/)
  })

  it('reports other start failures as not-running, retryable', async () => {
    h.loadMuseCatalog.mockRejectedValue(new Error('muse acp exited (code 1)'))
    const res = await list()
    expect(res.health).toMatchObject({ reason: 'not-running', retryable: true })
  })
})
