import { reactive } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../utils/notifyError', () => ({ notifyError: vi.fn() }))
vi.mock('../../utils/clipboard', () => ({ copyToClipboard: vi.fn() }))

import { diagEvent, reportBootFailure, startStartupSpan, startupSpans } from '../install'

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

  it('sends reactive data as a plain copy, which IPC would refuse otherwise', () => {
    diagReport.mockImplementation((report) => void structuredClone(report))
    win.api = { ...savedApi, diagnosticsEnabled: true, diagReport }
    const queue = reactive([{ id: 'q1', tags: ['a'] }])
    diagEvent('chat:queue', 'held', { queue, first: queue[0] })
    queue[0]!.tags.push('later')

    expect(diagReport.mock.results[0]!.type).toBe('return')
    expect(diagReport.mock.calls[0]![0].data).toEqual({
      queue: [{ id: 'q1', tags: ['a'] }],
      first: { id: 'q1', tags: ['a'] }
    })
  })

  it('reports an app that could not start, with diagnostics on or off', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    win.api = { ...savedApi, diagnosticsEnabled: false, diagReport }
    reportBootFailure('app', new Error('Failed to fetch dynamically imported module'))
    expect(diagReport.mock.calls[0]![0]).toMatchObject({
      level: 'error',
      tag: 'page:load',
      msg: 'app could not start',
      data: { error: { message: 'Failed to fetch dynamically imported module' } }
    })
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

  it('still sends warn and error when diagnostics is off (C13)', () => {
    win.api = { ...savedApi, diagnosticsEnabled: false, diagReport }
    diagEvent('background-tasks', 'persist failed', { convId: 'c1' }, 'warn')
    diagEvent('background-tasks', 'hydrate failed', { convId: 'c1' }, 'error')
    diagEvent('background-tasks', 'quiet', {}, 'debug')
    expect(diagReport).toHaveBeenCalledTimes(2)
    expect(diagReport.mock.calls[0][0].level).toBe('warn')
    expect(diagReport.mock.calls[1][0].level).toBe('error')
  })
})

describe('startup spans (WS31-10)', () => {
  it('records a span once, with start offset and duration', () => {
    win.api = { ...savedApi, diagnosticsEnabled: true, diagReport }
    const end = startStartupSpan('test.span')
    end({ folders: 2 })
    end()
    const recorded = startupSpans().filter((s) => s.label === 'test.span')
    expect(recorded).toHaveLength(1)
    expect(recorded[0].startMs).toBeGreaterThanOrEqual(0)
    expect(recorded[0].durationMs).toBeGreaterThanOrEqual(0)
  })

  it('only self-reports spans at or above the long-task threshold', () => {
    win.api = { ...savedApi, diagnosticsEnabled: true, diagReport }
    startStartupSpan('test.quick')()
    expect(
      diagReport.mock.calls.filter(([r]) => (r as { tag: string }).tag === 'perf:startup-span')
    ).toEqual([])
  })

  it('bounds the startup-span ring buffer at 32 entries, keeping the newest spans', () => {
    win.api = { ...savedApi, diagnosticsEnabled: true, diagReport }
    for (let i = 0; i < 40; i++) {
      startStartupSpan(`test.ring.${i}`)()
    }
    const spans = startupSpans()
    expect(spans).toHaveLength(32)
    expect(spans[0].label).toBe('test.ring.8')
    expect(spans[spans.length - 1].label).toBe('test.ring.39')
  })
})
