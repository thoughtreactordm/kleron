import { beforeEach, describe, expect, it, vi } from 'vitest'

const { settings, secrets } = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
  secrets: new Map<string, string>()
}))

vi.mock('../../../services/SettingsService', () => ({
  settingsService: { get: (key: string) => settings.get(key) }
}))
vi.mock('../../../services/secretsHost', () => ({
  getSecretsService: () => ({ get: (key: string) => secrets.get(key) ?? '' })
}))
vi.mock('../../../platform/executable', () => ({ resolveExecutable: () => null }))
vi.mock('../agyAcp', () => ({ AGY_COMMAND: 'agy' }))

import { agyApiSignIn, agyChatSignIn, agyDelegateSignIn } from '../agyApiAuth'

beforeEach(() => {
  settings.clear()
  secrets.clear()
})

describe('agyDelegateSignIn', () => {
  it('is the key sign-in while Antigravity is on', () => {
    settings.set('antigravity.enabled', true)
    settings.set('antigravity.apiAuth', 'api-key')
    secrets.set('antigravity.geminiApiKey', 'k-123')
    expect(agyDelegateSignIn()).toEqual({ kind: 'api-key', apiKey: 'k-123' })
  })

  it('is the Vertex sign-in while Antigravity is on', () => {
    settings.set('antigravity.enabled', true)
    settings.set('antigravity.apiAuth', 'vertex')
    expect(agyDelegateSignIn()).toEqual({ kind: 'vertex' })
  })

  it('is null when Antigravity is off, even with Google, a key, or Vertex set up', () => {
    settings.set('antigravity.enabled', false)
    settings.set('antigravity.apiAuth', 'google')
    expect(agyDelegateSignIn()).toBeNull()
    settings.set('antigravity.apiAuth', 'api-key')
    secrets.set('antigravity.geminiApiKey', 'k-123')
    expect(agyApiSignIn()).not.toBeNull()
    expect(agyDelegateSignIn()).toBeNull()
    settings.set('antigravity.apiAuth', 'vertex')
    expect(agyDelegateSignIn()).toBeNull()
  })

  it('is the Google sign-in while Antigravity is on', () => {
    settings.set('antigravity.enabled', true)
    settings.set('antigravity.apiAuth', 'google')
    expect(agyDelegateSignIn()).toEqual({ kind: 'google' })
  })

  it('is null when api-key is selected without a saved key', () => {
    settings.set('antigravity.enabled', true)
    settings.set('antigravity.apiAuth', 'api-key')
    expect(agyDelegateSignIn()).toBeNull()
  })

  it('leaves the chat sign-in alone (chat checks the opt-in at start)', () => {
    settings.set('antigravity.enabled', false)
    settings.set('antigravity.apiAuth', 'vertex')
    expect(agyChatSignIn()).toEqual({ kind: 'vertex' })
  })
})
