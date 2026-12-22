// toolGate recording tests — gate failure refusal and uncovered-tool records.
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

import { createToolGate } from '../toolGate'

describe('toolGate recording', () => {
  beforeEach(() => {
    diag.records.length = 0
  })

  it('records a throwing policy gate and still refuses the call', () => {
    const gate = createToolGate(
      () => {
        throw new Error('policy store unreadable')
      },
      'ids',
      'claude'
    )
    const verdict = gate.decide({ tool: 'Bash', input: {}, cwd: '/repo' })
    expect(verdict.allow).toBe(false)
    expect(diag.records).toEqual([
      expect.objectContaining({
        level: 'warn',
        tag: 'gate:tool-refused',
        data: expect.objectContaining({ tool: 'Bash', brand: 'claude' })
      })
    ])
  })

  it('records a finished tool with no gate decision', () => {
    const gate = createToolGate(() => ({ allow: true, reason: 'ok' }), 'ids', 'claude')
    expect(gate.covers('never-decided', 'Read')).toBe(false)
    expect(diag.records).toEqual([
      expect.objectContaining({
        level: 'warn',
        tag: 'gate:uncovered',
        data: expect.objectContaining({ callId: 'never-decided', tool: 'Read' })
      })
    ])
  })
})
