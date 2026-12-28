import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { InsightBatchItem } from '@shared/preview/insights'

const enableDomain = vi.fn(async () => {})
const disableDomain = vi.fn(async () => {})
const cdpListeners = new Set<(method: string, params: unknown) => void>()

vi.mock('./PreviewSessionManager', () => ({
  getPreviewSessionManager: () => ({
    get: (id: string) => (id === 'sess-1' ? { id: 'sess-1' } : undefined),
    getActiveTabId: () => 'tab-1',
    enableDomain,
    disableDomain,
    onCdpEvent: (_sid: string, listener: (method: string, params: unknown) => void) => {
      cdpListeners.add(listener)
      return () => {
        cdpListeners.delete(listener)
      }
    }
  })
}))

import { InsightsBridge } from './InsightsBridge'

describe('InsightsBridge.subscribeRecording', () => {
  const sendMock = vi.fn()
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: { send: sendMock }
  } as unknown as BrowserWindow

  beforeEach(() => {
    vi.useFakeTimers()
    enableDomain.mockClear()
    disableDomain.mockClear()
    sendMock.mockClear()
    cdpListeners.clear()
  })

  it('enables CDP domains while UI Insights is closed and releases cleanly on unsubscribe', async () => {
    const bridge = new InsightsBridge(() => fakeWindow)
    const received: InsightBatchItem[] = []

    const unsub = await bridge.subscribeRecording('sess-1', (item) => {
      received.push(item)
    })

    expect(bridge.isEnabled('sess-1')).toBe(false)
    expect(enableDomain).toHaveBeenCalledWith('sess-1', 'Runtime', 'insights')
    expect(enableDomain).toHaveBeenCalledWith('sess-1', 'Network', 'insights')
    expect(cdpListeners.size).toBe(1)

    for (const listener of cdpListeners) {
      listener('Runtime.consoleAPICalled', {
        type: 'error',
        args: [{ type: 'string', value: 'Hidden error' }],
        timestamp: 2000
      })
    }

    await vi.advanceTimersByTimeAsync(100)
    expect(received).toHaveLength(1)
    expect(received[0].kind === 'event' && received[0].event.summary).toBe('Hidden error')
    // UI IPC batch must NOT fire when Insights UI panel is disabled.
    expect(sendMock).not.toHaveBeenCalled()

    await unsub()
    expect(cdpListeners.size).toBe(0)
    expect(disableDomain).toHaveBeenCalledWith('sess-1', 'Runtime', 'insights')
    expect(disableDomain).toHaveBeenCalledWith('sess-1', 'Network', 'insights')

    vi.useRealTimers()
  })

  it('names the error type once in an uncaught error summary', async () => {
    const received: InsightBatchItem[] = []
    await new InsightsBridge(() => fakeWindow).subscribeRecording('sess-1', (item) => {
      received.push(item)
    })
    for (const listener of cdpListeners) {
      listener('Runtime.exceptionThrown', {
        timestamp: 1,
        exceptionDetails: {
          text: 'Uncaught',
          exception: { className: 'TypeError', description: 'TypeError: x is not a function' }
        }
      })
    }
    await vi.advanceTimersByTimeAsync(100)
    expect(received[0].kind === 'event' && received[0].event.summary).toBe(
      'TypeError: x is not a function'
    )
  })

  it('does not tear down domains if Insights UI is enabled when recording unsubscribes', async () => {
    const bridge = new InsightsBridge(() => fakeWindow)
    await bridge.enable('sess-1')
    expect(bridge.isEnabled('sess-1')).toBe(true)

    const unsub = await bridge.subscribeRecording('sess-1', () => {})
    await unsub()

    expect(disableDomain).not.toHaveBeenCalled()
    expect(cdpListeners.size).toBe(1)

    await bridge.disable('sess-1')
    expect(disableDomain).toHaveBeenCalledWith('sess-1', 'Runtime', 'insights')
    expect(cdpListeners.size).toBe(0)

    vi.useRealTimers()
  })
})
