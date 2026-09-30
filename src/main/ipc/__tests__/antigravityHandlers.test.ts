// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: { 'antigravity.overrideIdeVersion': '' } as Record<string, string>,
  listeners: [] as Array<() => void>,
  apply: vi.fn(),
  server: { name: 'shared-server' }
}))

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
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
  AntigravityServerManager: { shared: () => h.server, isInstalled: () => true }
}))
vi.mock('../../adapters/antigravity/models', () => ({ discoverGeminiCatalog: vi.fn() }))

import { registerAntigravityHandlers } from '../antigravityHandlers'

function changeSettings(next: Record<string, string>): void {
  Object.assign(h.settings, next)
  for (const cb of h.listeners) cb()
}

describe('registerAntigravityHandlers', () => {
  beforeEach(() => {
    h.settings['antigravity.overrideIdeVersion'] = ''
    h.listeners.length = 0
    h.apply.mockClear()
  })

  it('re-applies the server config when the IDE version override changes', () => {
    registerAntigravityHandlers()

    changeSettings({ 'antigravity.overrideIdeVersion': '1.23.0' })
    expect(h.apply).toHaveBeenCalledTimes(1)
    expect(h.apply).toHaveBeenCalledWith(h.server)
  })

  it('ignores settings changes that leave the override alone', () => {
    registerAntigravityHandlers()

    changeSettings({ 'chat.fontSize': '14' })
    changeSettings({ 'antigravity.overrideIdeVersion': '' })
    expect(h.apply).not.toHaveBeenCalled()
  })
})
