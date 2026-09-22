import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { copyToClipboard, readFromClipboard } from '../clipboard'

// The suite runs in a node environment (see vitest.config.ts), so `window.api`,
// `navigator.clipboard` and `document` are all stubbed per-test rather than
// provided by a DOM implementation.
const win = window as unknown as { api?: Record<string, unknown> }
const glob = globalThis as unknown as { document?: unknown }

const setNavigatorClipboard = (clipboard: unknown): void => {
  Object.assign(navigator, { clipboard })
}

const resetEnvironment = (): void => {
  vi.restoreAllMocks()
  delete win.api
  setNavigatorClipboard(undefined)
}

describe('copyToClipboard', () => {
  beforeEach(resetEnvironment)

  it('uses window.api.clipboardWriteText when available', async () => {
    const mockWrite = vi.fn().mockResolvedValue(true)
    win.api = { clipboardWriteText: mockWrite }

    const success = await copyToClipboard('test string')
    expect(mockWrite).toHaveBeenCalledWith('test string')
    expect(success).toBe(true)
  })

  it('falls back to navigator.clipboard.writeText when window.api is not present', async () => {
    const mockNavWrite = vi.fn().mockResolvedValue(undefined)
    setNavigatorClipboard({ writeText: mockNavWrite })

    const success = await copyToClipboard('test fallback')
    expect(mockNavWrite).toHaveBeenCalledWith('test fallback')
    expect(success).toBe(true)
  })

  it('falls back to navigator.clipboard when window.api.clipboardWriteText throws', async () => {
    const mockApiWrite = vi.fn().mockRejectedValue(new Error('IPC failure'))
    const mockNavWrite = vi.fn().mockResolvedValue(undefined)
    win.api = { clipboardWriteText: mockApiWrite }
    setNavigatorClipboard({ writeText: mockNavWrite })

    const success = await copyToClipboard('test ipc failure')
    expect(mockApiWrite).toHaveBeenCalledWith('test ipc failure')
    expect(mockNavWrite).toHaveBeenCalledWith('test ipc failure')
    expect(success).toBe(true)
  })

  // A Wayland compositor can refuse a write from an unfocused surface without
  // raising; the main process reports that as `false` rather than throwing.
  it('falls back when the native write resolves false (the OS refused it)', async () => {
    const mockNavWrite = vi.fn().mockResolvedValue(undefined)
    win.api = { clipboardWriteText: vi.fn().mockResolvedValue(false) }
    setNavigatorClipboard({ writeText: mockNavWrite })

    const success = await copyToClipboard('refused')
    expect(mockNavWrite).toHaveBeenCalledWith('refused')
    expect(success).toBe(true)
  })

  // These reach the execCommand tier, the only part of the module touching the
  // DOM. Stub just the surface it uses rather than pulling in jsdom.
  describe('execCommand fallback', () => {
    const stubDocument = (
      execResult: boolean,
      activeElement: { focus: () => void } | null = null
    ): void => {
      glob.document = {
        activeElement,
        createElement: () => ({
          style: {},
          setAttribute: vi.fn(),
          focus: vi.fn(),
          select: vi.fn(),
          value: ''
        }),
        body: { appendChild: vi.fn(), removeChild: vi.fn() },
        execCommand: vi.fn(() => execResult)
      }
    }

    const denyEarlierTiers = (): void => {
      win.api = { clipboardWriteText: vi.fn().mockResolvedValue(false) }
      setNavigatorClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) })
    }

    afterEach(() => {
      delete glob.document
    })

    it('reports failure when every tier fails, so callers skip the affirmation', async () => {
      denyEarlierTiers()
      stubDocument(false)
      expect(await copyToClipboard('nope')).toBe(false)
    })

    it('restores focus to the element execCommand stole it from', async () => {
      denyEarlierTiers()
      const previouslyFocused = { focus: vi.fn() }
      stubDocument(true, previouslyFocused)

      expect(await copyToClipboard('focus test')).toBe(true)
      expect(previouslyFocused.focus).toHaveBeenCalled()
    })
  })
})

describe('readFromClipboard', () => {
  beforeEach(resetEnvironment)

  it('reads through the native IPC bridge when available', async () => {
    win.api = { clipboardReadText: vi.fn().mockResolvedValue('native text') }
    expect(await readFromClipboard()).toBe('native text')
  })

  it('falls back to the web clipboard when the native read throws', async () => {
    win.api = { clipboardReadText: vi.fn().mockRejectedValue(new Error('nope')) }
    setNavigatorClipboard({ readText: vi.fn().mockResolvedValue('web text') })
    expect(await readFromClipboard()).toBe('web text')
  })

  it('returns an empty string when no path is available', async () => {
    expect(await readFromClipboard()).toBe('')
  })
})
