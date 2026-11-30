import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIAG_CHANNELS } from '@shared/diagnostics'

vi.mock('../../utils/notifyError', () => ({ notifyError: vi.fn() }))
vi.mock('../../utils/clipboard', () => ({ copyToClipboard: vi.fn() }))

import { diagEvent } from '../install'

type TestWindow = {
  api?: Record<string, unknown>
  electron?: { ipcRenderer: { send: ReturnType<typeof vi.fn> } }
}

const win = (globalThis as unknown as { window: TestWindow }).window
let send: ReturnType<typeof vi.fn>
let savedApi: TestWindow['api']

beforeEach(() => {
  send = vi.fn()
  savedApi = win.api
  win.electron = { ipcRenderer: { send } }
})

afterEach(() => {
  win.api = savedApi
  delete win.electron
})

describe('diagEvent', () => {
  it('sends a report when diagnostics is on', () => {
    win.api = { ...savedApi, diagnosticsEnabled: true }
    diagEvent('git:checkout-confirm', 'shown', { branch: 'feat/x', spaceId: 's1' })
    expect(send).toHaveBeenCalledTimes(1)
    const [channel, report] = send.mock.calls[0]
    expect(channel).toBe(DIAG_CHANNELS.REPORT)
    expect(report).toMatchObject({
      level: 'info',
      tag: 'git:checkout-confirm',
      msg: 'shown',
      data: { branch: 'feat/x', spaceId: 's1' }
    })
    expect(typeof report.epoch).toBe('string')
  })

  it('passes a level through and omits empty data', () => {
    win.api = { ...savedApi, diagnosticsEnabled: true }
    diagEvent('git:checkout-confirm', 'failed', undefined, 'warn')
    const report = send.mock.calls[0][1]
    expect(report.level).toBe('warn')
    expect('data' in report).toBe(false)
  })

  it('does nothing when diagnostics is off', () => {
    win.api = { ...savedApi, diagnosticsEnabled: false }
    diagEvent('git:checkout-confirm', 'shown')
    expect(send).not.toHaveBeenCalled()
  })
})
