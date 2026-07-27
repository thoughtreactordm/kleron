import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorView } from '@codemirror/view'
import { setupHarness } from './_harness'
import { useCodeStore } from '../code'

// ---------------------------------------------------------------------------
// Opening a file with `focus: true` — the command-palette path.
//
// The store cannot focus a view that has not mounted yet, so the intent is
// parked on the tab as `pendingFocus` and consumed by CodeTab on mount. That
// hand-off is pure store logic and runs in Node; what it drives (a real
// `EditorView` taking DOM focus) does not, so the view is stubbed.
// ---------------------------------------------------------------------------

function stubView(): { view: EditorView; focus: ReturnType<typeof vi.fn> } {
  const focus = vi.fn()
  return { view: { focus } as unknown as EditorView, focus }
}

describe('openFile focus intent', () => {
  let code: ReturnType<typeof useCodeStore>

  beforeEach(() => {
    setupHarness()
    code = useCodeStore()
    // The store defers focus by a frame to outlast overlay focus restoration;
    // Node has no rAF, so run the callback inline and assert synchronously.
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('arms pendingFocus on a freshly opened tab', () => {
    const id = code.openFile('/p/a.ts', 'x', 'typescript', { focus: true })
    expect(code.getTab(id)?.pendingFocus).toBe(true)
  })

  it('leaves pendingFocus unset by default, so passive opens do not steal focus', () => {
    const id = code.openFile('/p/a.ts', 'x', 'typescript')
    expect(code.getTab(id)?.pendingFocus).toBeFalsy()
  })

  it('arms pendingFocus on a preview tab that replaces another preview', () => {
    code.openFile('/p/a.ts', 'x', 'typescript', { preview: true })
    const id = code.openFile('/p/b.ts', 'y', 'typescript', { preview: true, focus: true })
    expect(code.getTab(id)?.pendingFocus).toBe(true)
  })

  it('defers to reveal, which focuses on its own', () => {
    const id = code.openFile('/p/a.ts', 'x\ny\nz', 'typescript', {
      focus: true,
      reveal: { line: 2, column: 1 }
    })
    expect(code.getTab(id)?.pendingFocus).toBeFalsy()
    expect(code.getTab(id)?.pendingReveal).toEqual({ line: 2, column: 1 })
  })

  it('consumes the intent once, focusing the mounted view', () => {
    const id = code.openFile('/p/a.ts', 'x', 'typescript', { focus: true })
    const { view, focus } = stubView()
    code.registerEditor(id, view)

    code.consumePendingFocus(id)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(code.getTab(id)?.pendingFocus).toBe(false)

    // A remount must not re-steal focus the user has since moved elsewhere.
    code.consumePendingFocus(id)
    expect(focus).toHaveBeenCalledTimes(1)
  })

  it('is a no-op for a tab that never asked for focus', () => {
    const id = code.openFile('/p/a.ts', 'x', 'typescript')
    const { view, focus } = stubView()
    code.registerEditor(id, view)

    code.consumePendingFocus(id)
    expect(focus).not.toHaveBeenCalled()
  })

  it('focuses an already-open file directly instead of arming the flag', () => {
    const id = code.openFile('/p/a.ts', 'x', 'typescript')
    const { view, focus } = stubView()
    code.registerEditor(id, view)

    // Re-opening the same path from the palette dedups onto the existing tab.
    const again = code.openFile('/p/a.ts', 'x', 'typescript', { focus: true })
    expect(again).toBe(id)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(code.getTab(id)?.pendingFocus).toBe(false)
  })

  it('arms the flag when the deduped tab has not mounted yet', () => {
    const id = code.openFile('/p/a.ts', 'x', 'typescript')
    const again = code.openFile('/p/a.ts', 'x', 'typescript', { focus: true })
    expect(again).toBe(id)
    expect(code.getTab(id)?.pendingFocus).toBe(true)
  })

  it('focuses when a preview tab is promoted by a pinned open', () => {
    const id = code.openFile('/p/a.ts', 'x', 'typescript', { preview: true })
    const { view, focus } = stubView()
    code.registerEditor(id, view)

    code.openFile('/p/a.ts', 'x', 'typescript', { preview: false, focus: true })
    expect(code.getTab(id)?.preview).toBe(false)
    expect(focus).toHaveBeenCalledTimes(1)
  })
})
