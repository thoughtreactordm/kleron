// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  settings: {
    'antigravity.overrideIdeVersion': '',
    'antigravity.chatTransport': 'cascade'
  } as Record<string, unknown>,
  listeners: [] as Array<() => void>,
  apply: vi.fn(),
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  discover: vi.fn(),
  server: { name: 'shared-server' },
  agyInstalled: true,
  signIn: vi.fn(() => ({ kind: 'google' }) as unknown),
  loadAgyCatalog: vi.fn(),
  cachedAgyCatalog: vi.fn(() => null as unknown)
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
vi.mock('../../adapters/antigravity/agyApiAuth', () => ({
  agyChatSignIn: h.signIn,
  agyInstalled: () => h.agyInstalled,
  readAntigravityTransport: () =>
    h.settings['antigravity.chatTransport'] === 'cascade' ? 'cascade' : 'acp'
}))
vi.mock('../../adapters/antigravity/agyCatalog', () => ({
  loadAgyCatalog: h.loadAgyCatalog,
  cachedAgyCatalog: h.cachedAgyCatalog
}))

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

describe('registerAntigravityHandlers on agy ACP', () => {
  beforeEach(() => {
    h.settings['antigravity.enabled'] = true
    h.settings['antigravity.chatTransport'] = 'acp'
    h.handlers.clear()
    h.discover.mockReset()
    h.loadAgyCatalog.mockReset()
    h.cachedAgyCatalog.mockReset().mockReturnValue(null)
    h.signIn.mockReset().mockReturnValue({ kind: 'google' })
    h.agyInstalled = true
    registerAntigravityHandlers()
  })

  afterEach(() => {
    h.settings['antigravity.chatTransport'] = 'cascade'
  })

  const list = async (): Promise<{
    models: Array<{ key: string; vendor?: string }>
    health: { state: string; reason?: string; detail?: string }
    account?: { signIn: string; plan: string | null }
    modes?: string[]
  }> => (await h.handlers.get('antigravity:listModels')!()) as never

  it("lists agy's models with the plan, and never asks the language server", async () => {
    h.loadAgyCatalog.mockResolvedValue({
      models: [
        { id: 'gemini-4-neon-high', name: 'Gemini 4 Neon (High)' },
        { id: 'claude-opus-5-5-high', name: 'Claude Opus 5.5 (High)' }
      ],
      modes: ['default', 'accept-edits', 'auto', 'plan'],
      tier: { name: 'Google AI Pro', id: 'g1-pro-tier' }
    })
    const res = await list()
    expect(res.models.map((m) => [m.key, m.vendor])).toEqual([
      ['gemini-4-neon-high', 'Google'],
      ['claude-opus-5-5-high', 'Anthropic']
    ])
    expect(res.health.state).toBe('ok')
    expect(res.account).toEqual({ signIn: 'google', plan: 'Google AI Pro' })
    expect(res.modes).toEqual(['default', 'accept-edits', 'auto', 'plan'])
    expect(h.discover).not.toHaveBeenCalled()
    expect(h.handlers.get('antigravity:isInstalled')!()).toBe(true)
  })

  it('says how to install agy when it is not on PATH', async () => {
    h.agyInstalled = false
    const res = await list()
    expect(res.health).toMatchObject({ reason: 'not-installed' })
    expect(res.health.detail).toMatch(/Install the Antigravity CLI/)
    expect(h.loadAgyCatalog).not.toHaveBeenCalled()
    expect(h.handlers.get('antigravity:isInstalled')!()).toBe(false)
  })

  it('reports a sign-in failure as not signed in', async () => {
    const { AgyStartError } = await import('../../adapters/antigravity/agyAcp')
    h.loadAgyCatalog.mockRejectedValue(
      new AgyStartError("agy isn't signed in to Google. Run `agy` in a terminal", 'auth')
    )
    const res = await list()
    expect(res.health).toMatchObject({ reason: 'not-signed-in' })
    expect(res.health.detail).toMatch(/Run `agy`/)
  })

  it('reports a key sign-in with no key saved', async () => {
    h.signIn.mockImplementation(() => {
      throw new Error('no key is saved')
    })
    const res = await list()
    expect(res.health).toMatchObject({ reason: 'not-signed-in', detail: 'no key is saved' })
  })
})
