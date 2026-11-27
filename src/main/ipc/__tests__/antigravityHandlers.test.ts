// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: { 'antigravity.overrideIdeVersion': '' } as Record<string, unknown>,
  listeners: [] as Array<() => void>,
  apply: vi.fn(),
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  discover: vi.fn(),
  server: { name: 'shared-server' }
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => h.handlers.set(channel, fn)
  }
}))
vi.mock('../../services/SettingsService', () => ({
  settingsService: {
    get: (key: string) => h.settings[key],
    onChange: (cb: () => void) => {
      h.listeners.push(cb)
      return () => {}
    }
  }
}))
vi.mock('../../adapters/antigravity/serverConfig', () => ({
  applyAntigravityServerConfig: h.apply
}))
vi.mock('../../adapters/antigravity/AntigravityServerManager', () => ({
  ANTIGRAVITY_DISABLED_MESSAGE: 'Antigravity is turned off.',
  AntigravityServerManager: { shared: () => h.server, isInstalled: () => true }
}))
vi.mock('../../adapters/antigravity/models', () => ({ discoverGeminiCatalog: h.discover }))

import { registerAntigravityHandlers } from '../antigravityHandlers'

function changeSettings(next: Record<string, unknown>): void {
  Object.assign(h.settings, next)
  for (const cb of h.listeners) cb()
}

describe('registerAntigravityHandlers', () => {
  beforeEach(() => {
    h.settings['antigravity.overrideIdeVersion'] = ''
    h.settings['antigravity.enabled'] = false
    h.listeners.length = 0
    h.handlers.clear()
    h.apply.mockClear()
    h.discover.mockReset()
  })

  it('applies the server config once at registration', () => {
    registerAntigravityHandlers()
    expect(h.apply).toHaveBeenCalledTimes(1)
    expect(h.apply).toHaveBeenCalledWith(h.server)
  })

  it('re-applies the server config when the IDE version override changes', () => {
    registerAntigravityHandlers()
    h.apply.mockClear()

    changeSettings({ 'antigravity.overrideIdeVersion': '1.23.0' })
    expect(h.apply).toHaveBeenCalledTimes(1)
    expect(h.apply).toHaveBeenCalledWith(h.server)
  })

  it('re-applies the server config when the opt-in flips', () => {
    registerAntigravityHandlers()
    h.apply.mockClear()

    changeSettings({ 'antigravity.enabled': true })
    changeSettings({ 'antigravity.enabled': false })
    expect(h.apply).toHaveBeenCalledTimes(2)
  })

  it('ignores settings changes that leave the override and opt-in alone', () => {
    registerAntigravityHandlers()
    h.apply.mockClear()

    changeSettings({ 'chat.fontSize': '14' })
    changeSettings({ 'antigravity.overrideIdeVersion': '' })
    expect(h.apply).not.toHaveBeenCalled()
  })

  it('reports not installed and an empty catalog while the opt-in is off', async () => {
    registerAntigravityHandlers()
    expect(h.handlers.get('antigravity:isInstalled')!()).toBe(false)
    const res = (await h.handlers.get('antigravity:listModels')!()) as {
      models: unknown[]
      health: { reason?: string }
    }
    expect(res.models).toEqual([])
    expect(res.health.reason).toBe('disabled')
    expect(h.discover).not.toHaveBeenCalled()
  })

  it('probes and discovers once the opt-in is on', async () => {
    h.settings['antigravity.enabled'] = true
    h.discover.mockResolvedValue({ models: [], health: { state: 'ok' } })
    registerAntigravityHandlers()
    expect(h.handlers.get('antigravity:isInstalled')!()).toBe(true)
    await h.handlers.get('antigravity:listModels')!()
    expect(h.discover).toHaveBeenCalledWith(h.server)
  })
})
