/**
 * Monaco editor drop handler scaffold.
 *
 * Handles files and context cards dragged into a Monaco editor. Because
 * `monaco.languages.registerDocumentDropEditProvider` is not available in the
 * bundled version of monaco-editor used here, drop handling is implemented via
 * DOM drag events on the editor container element.
 *
 * Current state: scaffold only — the handler is registered so the hook exists,
 * but the actual insertion logic is a no-op. Actual drop handling (file path
 * insertion, context card embedding) is deferred to M2.
 *
 * Usage:
 *   const disposable = registerEditorDropHandler(editor)
 *   // later:
 *   disposable.dispose()
 *
 * TODO (M2):
 *  - Handle DataTransfer type 'Files' → resolve path relative to project root
 *    and insert as a relative import or bare path at the cursor position.
 *  - Handle DataTransfer type CONTEXT_CARD_MIME → embed a context card reference
 *    comment (e.g. `// @context: <card-id>`) at the cursor position.
 *  - Provide visual drop-target feedback (dragover highlight) via a CSS class on
 *    the editor container.
 */

import type * as monaco from 'monaco-editor'

// ── Constants ──────────────────────────────────────────────────────────────

/**
 * MIME type used when dragging context cards from the AllUrBase UI into the editor.
 * Must match the `dataTransfer.setData()` call in the context card drag handler (M2).
 */
export const CONTEXT_CARD_MIME = 'application/x-allurbase-context-card'

// ── Disposable interface ───────────────────────────────────────────────────

/** Minimal disposable shape — matches monaco.IDisposable. */
export interface IDisposable {
  dispose(): void
}

// ── Drop handler ───────────────────────────────────────────────────────────

/**
 * Register DOM drop event listeners on the editor container so that files and
 * context cards dropped onto the Monaco surface can be handled by AllUrBase.
 *
 * @param editor - The Monaco standalone editor instance to attach drop handling to.
 * @returns An IDisposable that removes the event listeners when called.
 */
export function registerEditorDropHandler(
  editor: monaco.editor.IStandaloneCodeEditor
): IDisposable {
  const container = editor.getContainerDomNode()

  function onDragOver(e: DragEvent): void {
    // Prevent the browser's default behavior (open file) so our drop fires.
    if (hasHandledTypes(e.dataTransfer)) {
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
  }

  function onDrop(e: DragEvent): void {
    if (!hasHandledTypes(e.dataTransfer)) return
    e.preventDefault()

    // TODO (M2): Resolve drop position from e.clientX/clientY using
    //   editor.getTargetAtClientPoint(e.clientX, e.clientY)?.position
    // and insert the appropriate text at that position.

    const dt = e.dataTransfer
    if (!dt) return

    // TODO (M2): Handle file drops
    // if (dt.files.length > 0) { ... }

    // TODO (M2): Handle context card drops
    // const cardData = dt.getData(CONTEXT_CARD_MIME)
    // if (cardData) { ... }
  }

  container.addEventListener('dragover', onDragOver)
  container.addEventListener('drop', onDrop)

  return {
    dispose() {
      container.removeEventListener('dragover', onDragOver)
      container.removeEventListener('drop', onDrop)
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Returns true if the DataTransfer contains a MIME type that this handler
 * knows how to process. Used to gate dragover/drop interception.
 */
function hasHandledTypes(dt: DataTransfer | null): boolean {
  if (!dt) return false
  // File drops
  if (dt.types.includes('Files')) return true
  // Context card drops (M2)
  if (dt.types.includes(CONTEXT_CARD_MIME)) return true
  return false
}
