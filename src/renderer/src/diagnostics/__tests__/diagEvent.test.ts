import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../utils/notifyError', () => ({ notifyError: vi.fn() }))
vi.mock('../../utils/clipboard', () => ({ copyToClipboard: vi.fn() }))

import { diagEvent } from '../install'

type TestWindow = {
  api?: Record<string, unknown>
}

const win = (globalThis as unknown as { window: TestWindow }).window
let diagReport: ReturnType<typeof vi.fn>
let savedApi: TestWindow['api']

beforeEach(() => {
  diagReport = vi.fn()
  savedApi = win.api
})

afterEach(() => {
  win.api = savedApi
})

describe('diagEvent', () => {
  it('sends a report when diagnostics is on', () => {
    win.api = { ...savedApi, diagnosticsEnabled: true, diagReport }
    diagEvent('git:checkout-confirm', 'shown', { branch: 'feat/x', spaceId: 's1' })
    expect(diagReport).toHaveBeenCalledTimes(1)
    const [report] = diagReport.mock.calls[0]
    expect(report).toMatchObject({
      level: 'info',
      tag: 'git:checkout-confirm',
      msg: 'shown',
      data: { branch: 'feat/x', spaceId: 's1' }
    })
    expect(typeof report.epoch).toBe('string')
  })

  it('passes a level through and omits empty data', () => {
    win.api = { ...savedApi, diagnosticsEnabled: true, diagReport }
    diagEvent('git:checkout-confirm', 'failed', undefined, 'warn')
    const [report] = diagReport.mock.calls[0]
    expect(report.level).toBe('warn')
    expect('data' in report).toBe(false)
  })

  it('does nothing when diagnostics is off', () => {
    win.api = { ...savedApi, diagnosticsEnabled: false, diagReport }
    diagEvent('git:checkout-confirm', 'shown')
    expect(diagReport).not.toHaveBeenCalled()
  })
})
