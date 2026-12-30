import { describe, expect, it } from 'vitest'
import { diedUnexpectedly, type AgentProcessExit } from '../agentExit'

const died = (exit: Partial<AgentProcessExit>): boolean =>
  diedUnexpectedly({ code: null, signal: null, stderr: false, oomRuledOut: false, ...exit })

describe('diedUnexpectedly', () => {
  it('is a signal, or an error code with nothing on stderr', () => {
    expect(died({ signal: 'SIGSEGV', stderr: true })).toBe(true)
    expect(died({ signal: 'SIGTERM' })).toBe(true)
    // Ending the process in Task Manager.
    expect(died({ code: 1 })).toBe(true)
  })

  it('is not an exit that the agent explained, or a clean one', () => {
    expect(died({ code: 1, stderr: true })).toBe(false)
    expect(died({ code: 0 })).toBe(false)
    expect(died({})).toBe(false)
  })

  it('is not a kill that may be the system running out of memory', () => {
    expect(died({ signal: 'SIGKILL' })).toBe(false)
    expect(died({ code: 137 })).toBe(false)
    expect(died({ signal: 'SIGKILL', oomRuledOut: true })).toBe(true)
  })
})
