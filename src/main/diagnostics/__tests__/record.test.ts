import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

describe('recordDiagnostic', () => {
  let mod: typeof import('../record')

  beforeEach(async () => {
    vi.resetModules()
    mod = await import('../record')
  })

  afterEach(() => {
    mod.setDiagnosticsSink(null)
  })

  it('defaults src to main and writes straight to an attached sink', () => {
    const sink = vi.fn()
    mod.setDiagnosticsSink(sink)
    expect(mod.recordDiagnostic({ level: 'warn', tag: 'x:y', msg: 'm', data: { n: 1 } })).toBe(true)
    expect(sink).toHaveBeenCalledWith({
      src: 'main',
      level: 'warn',
      tag: 'x:y',
      msg: 'm',
      data: { n: 1 }
    })
  })

  it('buffers records made before install and flushes them in order, stamped', () => {
    expect(mod.recordDiagnostic({ level: 'info', tag: 'a:one', msg: '1' })).toBe(false)
    expect(mod.recordDiagnostic({ level: 'info', tag: 'a:two', msg: '2' })).toBe(false)
    const sink = vi.fn()
    mod.setDiagnosticsSink(sink)
    expect(sink.mock.calls.map(([e]) => e.tag)).toEqual(['a:one', 'a:two'])
    expect(typeof sink.mock.calls[0][0].ts).toBe('string')
    sink.mockClear()
    mod.setDiagnosticsSink(sink)
    expect(sink).not.toHaveBeenCalled()
  })

  it('caps the pre-install buffer, keeping the newest', () => {
    for (let i = 0; i < mod.PENDING_RECORDS_MAX + 5; i++) {
      mod.recordDiagnostic({ level: 'debug', tag: 'b:n', msg: String(i) })
    }
    const sink = vi.fn()
    mod.setDiagnosticsSink(sink)
    expect(sink).toHaveBeenCalledTimes(mod.PENDING_RECORDS_MAX)
    expect(sink.mock.calls[0][0].msg).toBe('5')
  })

  it('never throws when the sink throws', () => {
    mod.setDiagnosticsSink(() => {
      throw new Error('disk gone')
    })
    expect(mod.recordDiagnostic({ level: 'error', tag: 'c:d', msg: 'm' })).toBe(false)
  })
})
