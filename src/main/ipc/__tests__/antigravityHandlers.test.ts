// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  enabled: true,
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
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
vi.mock('../../services/secretsHost', () => ({ secretsReady: () => Promise.resolve() }))
vi.mock('../../adapters/antigravity/agyApiAuth', () => ({
  agyChatSignIn: h.signIn,
  agyInstalled: () => h.agyInstalled,
  readAntigravityEnabled: () => h.enabled
}))
vi.mock('../../adapters/antigravity/agyCatalog', () => ({
  loadAgyCatalog: h.loadAgyCatalog,
  cachedAgyCatalog: h.cachedAgyCatalog
}))

import { registerAntigravityHandlers } from '../antigravityHandlers'

describe('registerAntigravityHandlers while the opt-in is off', () => {
  beforeEach(() => {
    h.enabled = false
    h.handlers.clear()
    h.loadAgyCatalog.mockReset()
    registerAntigravityHandlers()
  })

  it('reports not installed and an empty catalog, and never starts agy', async () => {
    expect(h.handlers.get('antigravity:isInstalled')!()).toBe(false)
    const res = (await h.handlers.get('antigravity:listModels')!()) as {
      models: unknown[]
      health: { reason?: string }
    }
    expect(res.models).toEqual([])
    expect(res.health.reason).toBe('disabled')
    expect(h.loadAgyCatalog).not.toHaveBeenCalled()
  })
})

describe('registerAntigravityHandlers on agy ACP', () => {
  beforeEach(() => {
    h.enabled = true
    h.handlers.clear()
    h.loadAgyCatalog.mockReset()
    h.cachedAgyCatalog.mockReset().mockReturnValue(null)
    h.signIn.mockReset().mockReturnValue({ kind: 'google' })
    h.agyInstalled = true
    registerAntigravityHandlers()
  })

  const list = async (): Promise<{
    models: Array<{ key: string; vendor?: string }>
    health: { state: string; reason?: string; detail?: string }
    account?: { signIn: string; plan: string | null }
    modes?: string[]
  }> => (await h.handlers.get('antigravity:listModels')!()) as never

  it("lists agy's models with the plan", async () => {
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
