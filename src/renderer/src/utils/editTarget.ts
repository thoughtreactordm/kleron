/**
 * Captures focus and selection before a menu takes focus, so an edit command picked from a context
 * menu or the Edit menu runs against the element the user was working in.
 */
export interface EditTarget {
  focused: HTMLElement | null
  /** Document selection — clicking a menu item can clobber it. */
  range: Range | null
}

export function captureEditTarget(): EditTarget {
  const selection = window.getSelection()
  return {
    focused: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    range: selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null
  }
}

export function restoreEditTarget({ focused, range }: EditTarget): void {
  if (focused && focused !== document.body) focused.focus({ preventScroll: true })
  // Text fields keep their own selection across blur; only DOM ranges need it.
  const isField = focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
  if (range && !isField) {
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }
}

/** Whether the target accepts text edits (fields, contenteditable — CodeMirror, TipTap). */
export function isEditableTarget({ focused }: EditTarget): boolean {
  if (!focused || !focused.isConnected) return false
  if (focused instanceof HTMLTextAreaElement) return !focused.readOnly && !focused.disabled
  if (focused instanceof HTMLInputElement) {
    return !focused.readOnly && !focused.disabled && !NON_TEXT_INPUTS.has(focused.type)
  }
  return focused.isContentEditable
}

const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
])
