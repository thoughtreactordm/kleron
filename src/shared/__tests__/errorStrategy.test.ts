import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorMessage, reportCritical, swallowTransient } from '../errorStrategy'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('errorMessage', () => {
  it('extracts the message from an Error', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
  })

  it('passes strings through unchanged', () => {
    expect(errorMessage('plain string')).toBe('plain string')
  })

  it('stringifies non-error values', () => {
    expect(errorMessage(42)).toBe('42')
    expect(errorMessage(null)).toBe('null')
  })

  it("strips Electron's IPC invoke wrapper, keeping main's message", () => {
    const wrapped = new Error(
      "Error invoking remote method 'fs:readFile': Error: EACCES: permission denied, open 'C:\\x.md'"
    )
    expect(errorMessage(wrapped)).toBe("EACCES: permission denied, open 'C:\\x.md'")
    expect(errorMessage("Error invoking remote method 'a:b': plain")).toBe('plain')
  })
})

describe('swallowTransient', () => {
  it('returns the fallback when used as a .catch() handler', async () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const result = await Promise.reject(new Error('poll failed')).catch(
      swallowTransient(0, 'git poll')
    )
    expect(result).toBe(0)
    expect(debug).toHaveBeenCalledOnce()
    expect(debug.mock.calls[0][0]).toContain('git poll')
  })

  it('preserves the fallback type and value', () => {
    const fallback = { ahead: 0, behind: 0 }
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    const handler = swallowTransient(fallback, 'ahead/behind')
    expect(handler(new Error('x'))).toBe(fallback)
  })

  it('logs at debug level, not error', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    swallowTransient(null, 'ctx')(new Error('nope'))
    expect(debug).toHaveBeenCalledOnce()
    expect(error).not.toHaveBeenCalled()
  })
})

describe('reportCritical', () => {
  it('logs at error level and returns the error message', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cause = new Error('db write failed')
    const message = reportCritical('chat-persist: agent message', cause)

    expect(message).toBe('db write failed')
    expect(error).toHaveBeenCalledOnce()
    expect(error.mock.calls[0][0]).toContain('chat-persist: agent message')
  })

  it('normalizes non-Error causes', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(reportCritical('ctx', 'string failure')).toBe('string failure')
  })
})
