import { beforeEach, describe, expect, it, vi } from 'vitest'

const diag = vi.hoisted(() => ({
  records: [] as Array<{ level: string; tag: string; data?: Record<string, unknown> }>
}))
vi.mock('../../diagnostics/record', () => ({
  recordDiagnostic: (r: { level: string; tag: string; data?: Record<string, unknown> }) => {
    diag.records.push(r)
    return true
  }
}))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp/kleron-gatehook-test' } }))

import { openGateHook, registerGateRouteOpener } from '../gateHook'

describe('openGateHook failure recording', () => {
  beforeEach(() => {
    diag.records.length = 0
  })

  it('records gate:hook-failed at error level and still throws (fail closed)', async () => {
    await expect(
      openGateHook({ brand: 'claude', scope: 'shell', answer: () => '', dirName: 'gate-test' })
    ).rejects.toThrow(/no gate route opener/)
    expect(diag.records).toEqual([
      expect.objectContaining({
        level: 'error',
        tag: 'gate:hook-failed',
        data: expect.objectContaining({ brand: 'claude', scope: 'shell', failOpen: false })
      })
    ])
  })

  it('returns null and logs a warning when failOpen is true', async () => {
    const hook = await openGateHook({
      brand: 'antigravity',
      scope: 'tools',
      failOpen: true,
      answer: () => '',
      dirName: 'gate-test'
    })
    expect(hook).toBeNull()
    expect(diag.records).toEqual([
      expect.objectContaining({
        level: 'warn',
        tag: 'gate:hook-failed',
        data: expect.objectContaining({ brand: 'antigravity', scope: 'tools', failOpen: true })
      })
    ])
  })

  it('refuses the run without repeating what the hook printed', async () => {
    const close = vi.fn()
    registerGateRouteOpener(async () => ({ url: 'http://127.0.0.1:1', close }))
    vi.stubEnv('NODE_OPTIONS', '--require=/nowhere/secret-token-123.cjs')
    try {
      const refused = await openGateHook({
        brand: 'claude',
        scope: 'shell',
        answer: () => '',
        dirName: 'gate-test'
      }).catch((err: Error) => err)
      expect(refused).toBeInstanceOf(Error)
      const { message } = refused as Error
      expect(message).toMatch(/exit \d+, 0 characters of output, [1-9]\d* of errors/)
      expect(message).toContain('the run was refused')
      expect(message).not.toContain('secret-token')
      expect(JSON.stringify(diag.records)).not.toContain('secret-token')
      expect(close).toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})
