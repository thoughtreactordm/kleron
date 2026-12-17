import { describe, expect, it } from 'vitest'
import type { ChildProcess } from 'child_process'
import { killProcessGroup } from '../processTree'

describe('killProcessGroup', () => {
  it('is safe when proc.pid is undefined', () => {
    const child = { pid: undefined, kill: () => {} } as unknown as ChildProcess
    expect(() => killProcessGroup(child, 'SIGTERM')).not.toThrow()
  })

  it('is safe when the process is already dead', () => {
    const child = {
      pid: 12345,
      kill: () => {
        throw new Error('ESRCH')
      }
    } as unknown as ChildProcess
    expect(() => killProcessGroup(child, 'SIGTERM')).not.toThrow()
  })

  it('handles errors in kill gracefully', () => {
    const child = {
      pid: 12345,
      kill: () => {
        throw new Error('Unknown error')
      }
    } as unknown as ChildProcess
    expect(() => killProcessGroup(child, 'SIGTERM')).not.toThrow()
  })
})
