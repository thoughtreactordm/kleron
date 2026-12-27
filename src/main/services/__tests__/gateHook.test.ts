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

import { openGateHook } from '../gateHook'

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
})
