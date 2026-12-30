/**
 * CodeMirror foundation — the public surface every editing panel builds on.
 *
 * See `.kleron/wiki/spec-codemirror-editor` for the architecture and what
 * ported from the previous engine vs. died with it.
 */

// Binds the code store's reveal/run verbs (see storeVerbs.ts).
import './storeVerbs'

export { createEditor, type EditorHandle } from './createEditor'

export { createMergeEditor, type DiffChunkState, type MergeHandle } from './merge'

export { diffActions } from './diffActions'

export { docToFileText } from './docRegistry'

export { rememberCursor, recallCursor } from './cursorMemory'

export { languageIdFromPath, lspLanguageIdFromPath, type LanguageId } from './languages'

export { formatDocumentHandler } from './commandRegistry'

export {
  applySearchQuery,
  countMatches,
  editorOverlay,
  headlessSearch,
  jumpToLine,
  previewLine,
  readSearchQuery,
  searchActions,
  type QuickPickRequest,
  type SearchMatchCount
} from './search'

// Only the two seams a panel or composable actually reaches for.
export { notifyDocumentSaved, setNavigationHost } from './lsp'
