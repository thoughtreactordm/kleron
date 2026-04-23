/**
 * Monaco editor drop handler.
 *
 * Handles files and context cards dragged into a Monaco editor. Because
 * `monaco.languages.registerDocumentDropEditProvider` is not available in the
 * bundled version of monaco-editor used here, drop handling is implemented via
 * DOM drag events on the editor container element.
 *
 * Usage:
 *   const disposable = registerEditorDropHandler(editor)
 *   // later:
 *   disposable.dispose()
 */

import type * as monaco from 'monaco-editor'

// ── Constants ──────────────────────────────────────────────────────────────

/**
 * MIME type used when dragging context cards from the AllUrBase UI into the editor.
 * Must match the `dataTransfer.setData()` call in the context card drag handler.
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
 * File drops insert a relative or absolute path at the drop position.
 * Context card drops embed a `// @context: <card-id>` comment at the drop position.
 *
 * @param editor - The Monaco standalone editor instance to attach drop handling to.
 * @returns An IDisposable that removes the event listeners when called.
 */
export function registerEditorDropHandler(
  editor: monaco.editor.IStandaloneCodeEditor
): IDisposable {
  const container = editor.getContainerDomNode()

  function onDragOver(e: DragEvent): void {
    if (hasHandledTypes(e.dataTransfer)) {
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
      container.classList.add('drop-target-active')
    }
  }

  function onDragLeave(): void {
    container.classList.remove('drop-target-active')
  }

  function onDrop(e: DragEvent): void {
    container.classList.remove('drop-target-active')
    if (!hasHandledTypes(e.dataTransfer)) return
    e.preventDefault()

    const dt = e.dataTransfer
    if (!dt) return

    const target = editor.getTargetAtClientPoint(e.clientX, e.clientY)
    const dropPosition = target?.position ?? editor.getPosition()
    if (!dropPosition) return

    if (dt.files.length > 0) {
      const paths = Array.from(dt.files)
        .map((f) => (f as unknown as { path?: string }).path ?? f.name)
        .join(', ')
      insertAtPosition(editor, dropPosition, paths)
      return
    }

    const cardData = dt.getData(CONTEXT_CARD_MIME)
    if (cardData) {
      try {
        const card = JSON.parse(cardData) as { id: string; title: string }
        insertAtPosition(editor, dropPosition, `// @context: ${card.id} — ${card.title}`)
      } catch {
        insertAtPosition(editor, dropPosition, `// @context: ${cardData}`)
      }
    }
  }

  container.addEventListener('dragover', onDragOver)
  container.addEventListener('dragleave', onDragLeave)
  container.addEventListener('drop', onDrop)

  return {
    dispose() {
      container.removeEventListener('dragover', onDragOver)
      container.removeEventListener('dragleave', onDragLeave)
      container.removeEventListener('drop', onDrop)
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

function hasHandledTypes(dt: DataTransfer | null): boolean {
  if (!dt) return false
  if (dt.types.includes('Files')) return true
  if (dt.types.includes(CONTEXT_CARD_MIME)) return true
  return false
}

function insertAtPosition(
  editor: monaco.editor.IStandaloneCodeEditor,
  position: monaco.IPosition,
  text: string
): void {
  const model = editor.getModel()
  if (!model) return

  editor.executeEdits('drop-provider', [
    {
      range: {
        startLineNumber: position.lineNumber,
        startColumn: position.column,
        endLineNumber: position.lineNumber,
        endColumn: position.column
      },
      text,
      forceMoveMarkers: true
    }
  ])
  editor.focus()
}
