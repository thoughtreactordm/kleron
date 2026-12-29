/**
 * CodeMirror foundation — the public surface every editing panel builds on.
 *
 * See `.kleron/wiki/spec-codemirror-editor` for the architecture and what
 * ported from the previous engine vs. died with it.
 */

// Binds the code store's reveal/run verbs (see storeVerbs.ts).
import './storeVerbs'

export {
  createEditor,
  editorFoundation,
  type CreateEditorOptions,
  type EditorFoundation,
  type EditorFoundationOptions,
  type EditorHandle
} from './createEditor'

export {
  createMergeEditor,
  type CreateMergeEditorOptions,
  type DiffChunkState,
  type DiffLayout,
  type MergeHandle
} from './merge'

export { diffActions, type DiffActions } from './diffActions'

export {
  acquireDoc,
  releaseDoc,
  getDocForPath,
  hasDocForPath,
  pathForDoc,
  syncDoc,
  docToFileText,
  registeredPaths,
  type DocEntry
} from './docRegistry'

export { rememberCursor, recallCursor, forgetCursor, type CursorPosition } from './cursorMemory'

export {
  languageIdFromPath,
  lspLanguageIdFromPath,
  loadLanguage,
  loadLanguageForPath,
  isLanguageId,
  LANGUAGE_IDS,
  type LanguageId
} from './languages'

export {
  buildCompletionSources,
  completionExtensions,
  type CompletionConfig,
  type GhostTextContext,
  type GhostTextProvider,
  type GhostTextSuggestion
} from './completion'

export { wikiCompletion, wikiCompletionSource } from './wikiCompletion'

export {
  buildInsertText,
  filterEntries,
  isVaultPath,
  matchWikilinkPrefix
} from './wikiCompletionMatching'

export {
  EDITOR_COMMANDS,
  cmKeyToBinding,
  editorCommandBinding,
  editorCommandKeymap,
  editorKeyBindings,
  formatDocumentHandler,
  getEditorCommand,
  runEditorCommandOn,
  type EditorCommand,
  type EditorCommandCategory
} from './commandRegistry'

export {
  applySearchQuery,
  countMatches,
  editorOverlay,
  headlessSearch,
  jumpToLine,
  previewLine,
  readSearchQuery,
  resolveLinePosition,
  searchActions,
  type EditorOverlayHandlers,
  type QuickPickItem,
  type QuickPickRequest,
  type SearchMatchCount,
  type SearchQueryPatch,
  type SearchQuerySpec
} from './search'

// Only the two seams a panel or composable actually reaches for. The rest of
// the LSP surface — server status, capabilities, the converters — is reachable
// at `@renderer/codemirror/lsp` by whoever needs it next.
export {
  notifyDocumentSaved,
  setNavigationHost,
  type LspDocumentInfo,
  type NavigationHost
} from './lsp'

export {
  readEditorSettings,
  displayExtensions,
  behaviorExtensions,
  wrapExtensions,
  type EditorSettings
} from './settingsExtensions'
