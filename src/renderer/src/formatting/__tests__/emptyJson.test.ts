import { describe, expect, it, vi } from 'vitest'
import { formatCode } from '../index'

describe('formatCode on empty JSON files', () => {
  it.each([
    ['empty json', '', 'json', '/test/empty.json'],
    ['whitespace-only json', '  \n\t ', 'json', '/test/empty.json'],
    ['empty jsonc', '', 'jsonc', '/test/empty.jsonc'],
    ['whitespace-only jsonc', '\n  \n', 'jsonc', '/test/empty.jsonc']
  ])(
    'returns %s unchanged without calling formatter IPC or logging errors',
    async (_label, source, languageId, filePath) => {
      const prettierSpy = vi.fn()
      const biomeSpy = vi.fn()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const win = globalThis.window as unknown as { api?: Record<string, unknown> }
      const prevApi = win.api
      win.api = {
        ...(prevApi ?? {}),
        formatterPrettierFormat: prettierSpy,
        formatterBiomeFormat: biomeSpy
      }

      try {
        const result = await formatCode(source, languageId, filePath)
        expect(result).toBe(source)
        expect(prettierSpy).not.toHaveBeenCalled()
        expect(biomeSpy).not.toHaveBeenCalled()
        expect(warnSpy).not.toHaveBeenCalled()
        expect(errorSpy).not.toHaveBeenCalled()
      } finally {
        win.api = prevApi
        warnSpy.mockRestore()
        errorSpy.mockRestore()
      }
    }
  )
})
