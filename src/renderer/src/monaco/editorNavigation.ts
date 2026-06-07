/**
 * Cross-file navigation for standalone Monaco editors.
 *
 * Standalone Monaco ships go-to-definition / find-references / peek as built-in
 * actions, but its default editor service only ever reveals targets that live
 * in the *currently focused* model. When a definition resolves to a different
 * file, the default service returns null and the jump silently does nothing —
 * which is why Ctrl-clicking a symbol from another file appeared broken.
 *
 * We patch the shared `ICodeEditorService.openCodeEditor` once so that any
 * navigation to a different file routes through the app's editor panel: the
 * target file is opened (or its existing tab activated) and the requested line
 * is revealed. Same-file jumps fall through to Monaco's default behaviour.
 *
 * Note on scope: Monaco's TS worker only knows files it has loaded (i.e. files
 * that are currently open as models). Navigation therefore resolves across the
 * set of open files; jumping into a file that has never been opened in this
 * session is a known limitation of the in-browser language service.
 */

import type * as monaco from 'monaco-editor'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { pathForUri } from './modelRegistry'

interface OpenCodeEditorInput {
  resource: monaco.Uri
  options?: { selection?: monaco.IRange }
}

type OpenCodeEditorFn = (
  input: OpenCodeEditorInput,
  source: monaco.editor.ICodeEditor | null,
  sideBySide?: boolean
) => Promise<monaco.editor.ICodeEditor | null>

interface PatchableEditorService {
  openCodeEditor: OpenCodeEditorFn
  __kleronNavPatched?: boolean
}

let patched = false

/**
 * Patch the shared standalone code editor service so cross-file navigation
 * opens the target in the editor panel. Idempotent: the service is a singleton
 * shared by every standalone editor, so we only patch the first time.
 *
 * @param editor Any mounted standalone editor — used to reach the shared
 *               `_codeEditorService` instance.
 */
export function installEditorOpener(editor: monaco.editor.IStandaloneCodeEditor): void {
  if (patched) return

  // `_codeEditorService` is the shared StandaloneCodeEditorService singleton.
  // It is private API, but overriding openCodeEditor here is the established
  // way to teach standalone Monaco how to open files it doesn't own.
  const service = (editor as unknown as { _codeEditorService?: PatchableEditorService })
    ._codeEditorService
  if (!service || service.__kleronNavPatched) return

  const base = service.openCodeEditor.bind(service)

  service.openCodeEditor = async (input, sourceEditor, sideBySide) => {
    const sourceUri = sourceEditor?.getModel()?.uri
    const sameFile = sourceUri && sourceUri.toString() === input.resource.toString()

    // Same-file jump → let Monaco reveal it in place (preserves the active tab).
    if (sameFile) return base(input, sourceEditor, sideBySide)

    // Different file → open/activate its tab and reveal the target line.
    const filepath = pathForUri(input.resource)
    const selection = input.options?.selection
    try {
      await useEditorPanel().openFile(filepath, {
        pin: true,
        line: selection?.startLineNumber,
        column: selection?.startColumn
      })
    } catch (err) {
      console.error('[editorNavigation] failed to open target file:', filepath, err)
    }
    // Returning the source editor signals the navigation was handled.
    return sourceEditor ?? null
  }

  service.__kleronNavPatched = true
  patched = true
}
