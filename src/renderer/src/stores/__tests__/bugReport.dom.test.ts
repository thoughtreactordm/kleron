// Bug-report capture plain-copies the error context so recapture after a failed first attempt does not clone-fail on the reactive ref value.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { isReactive } from 'vue'
import { useBugReportStore } from '../bugReport'

const diagCaptureBugReport = vi.fn<(input: { error?: unknown }) => Promise<object>>(
  async () => ({})
)

beforeEach(() => {
  vi.clearAllMocks()
  setActivePinia(createPinia())
  ;(globalThis as unknown as { window: { api: unknown } }).window.api = {
    platform: 'linux',
    diagCaptureBugReport
  }
})

describe('bugReport store — recapture sends plain data', () => {
  it('recapture passes a non-proxy error context to IPC', async () => {
    const store = useBugReportStore()
    store.open({ title: 'Boom', description: 'broken' })
    await vi.waitFor(() => expect(diagCaptureBugReport).toHaveBeenCalledTimes(1))
    store.recapture()
    await vi.waitFor(() => expect(diagCaptureBugReport).toHaveBeenCalledTimes(2))
    const arg = diagCaptureBugReport.mock.calls[1][0]
    expect(arg.error).toEqual({ title: 'Boom', description: 'broken' })
    expect(isReactive(arg.error)).toBe(false)
    expect(() => structuredClone(arg)).not.toThrow()
  })
})
