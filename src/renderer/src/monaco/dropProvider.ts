/**
 * Monaco editor drop handler.
 *
 * Handles files and context cards dragged into a Monaco editor. Because
 * `monaco.languages.registerDocumentDropEditProvider` is not available in the
 * bundled version of monaco-editor used here, drop handling is implemented via
 * DOM drag events on the editor container element.
 *
 * Usage:
 *   const disposable = registerEditorDropHandler(editor, { openFile })
 *   // later:
 *   disposable.dispose()
 */

import type * as monaco from 'monaco-editor'
import type { ContextCard } from '@shared/contextCards'

// ── Constants ──────────────────────────────────────────────────────────────

/**
 * MIME type used when dragging context cards from the AllUrBase UI into the editor.
 * Must match the `dataTransfer.setData()` call in the context card drag handler.
 */
export const CONTEXT_CARD_MIME = 'application/x-allurbase-context-card'

// ── Interfaces ─────────────────────────────────────────────────────────────

/** Minimal disposable shape — matches monaco.IDisposable. */
export interface IDisposable {
  dispose(): void
}

/** Callbacks provided by the host component — kept separate from Monaco to avoid Vue coupling. */
export interface DropHandlerCallbacks {
  /** Open the given file path in an editor tab. */
  openFile: (filePath: string) => Promise<void>
}

// ── Drop handler ───────────────────────────────────────────────────────────

/**
 * Register DOM drop event listeners on the editor container so that files and
 * context cards dropped onto the Monaco surface can be handled by AllUrBase.
 *
 * - OS file drops open each file in a new editor tab.
 * - Context card drops with type 'file' open the file in a new editor tab.
 * - All other context card drops insert the card's text content at the drop cursor.
 *
 * @param editor    - The Monaco standalone editor instance to attach drop handling to.
 * @param callbacks - Host-provided callbacks (e.g. openFile) that require Vue context.
 * @returns An IDisposable that removes the event listeners when called.
 */
export function registerEditorDropHandler(
  editor: monaco.editor.IStandaloneCodeEditor,
  callbacks: DropHandlerCallbacks
): IDisposable {
  const container = editor.getContainerDomNode()

  // Use capture phase so our handlers fire BEFORE Monaco's internal DnD
  // handlers. Without this, Monaco intercepts the text/plain data and inserts
  // the raw file path as text, swallowing the event before we see it.

  function onDragOver(e: DragEvent): void {
    if (!hasHandledTypes(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    container.classList.add('drop-target-active')
    const pos = editor.getTargetAtClientPoint(e.clientX, e.clientY)?.position
    if (pos) editor.setPosition(pos)
  }

  function onDragLeave(): void {
    container.classList.remove('drop-target-active')
  }

  function onDrop(e: DragEvent): void {
    container.classList.remove('drop-target-active')
    if (!hasHandledTypes(e.dataTransfer)) return
    e.preventDefault()
    e.stopPropagation()

    const dt = e.dataTransfer
    if (!dt) return

    const target = editor.getTargetAtClientPoint(e.clientX, e.clientY)
    const dropPosition = target?.position ?? editor.getPosition()
    if (!dropPosition) return

    // OS file drop → open each file in an editor tab
    if (dt.files.length > 0) {
      for (const file of Array.from(dt.files)) {
        const path = (file as unknown as { path?: string }).path ?? file.name
        callbacks.openFile(path).catch((err) => {
          console.error('[dropProvider] Failed to open dropped file:', path, err)
        })
      }
      return
    }

    // Context card drop
    const cardData = dt.getData(CONTEXT_CARD_MIME)
    if (!cardData) return

    try {
      const card = JSON.parse(cardData) as ContextCard
      if (card.type === 'file' && typeof card.content === 'string') {
        callbacks.openFile(card.content).catch((err) => {
          console.error('[dropProvider] Failed to open context card file:', card.content, err)
        })
      } else {
        insertAtPosition(editor, dropPosition, extractCardText(card))
      }
    } catch {
      insertAtPosition(editor, dropPosition, cardData)
    }
  }

  container.addEventListener('dragover', onDragOver, true)
  container.addEventListener('dragleave', onDragLeave, true)
  container.addEventListener('drop', onDrop, true)

  return {
    dispose() {
      container.removeEventListener('dragover', onDragOver, true)
      container.removeEventListener('dragleave', onDragLeave, true)
      container.removeEventListener('drop', onDrop, true)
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

/**
 * Extract a plain-text string from a context card for insertion into the editor.
 * Prefer `content` when it is a string, fall back to `preview`, then `summary`.
 */
function extractCardText(card: ContextCard): string {
  if (typeof card.content === 'string') return card.content
  if (card.preview) return card.preview
  return card.summary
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
