/**
 * CodeMirror foundation — the public surface every editing panel builds on.
 *
 * Replaces `src/renderer/src/monaco/`. See `.kleron/wiki/spec-codemirror-editor`
 * for the architecture and what ports vs. dies.
 */

export { createEditor, type CreateEditorOptions, type EditorHandle } from './createEditor'

export {
  acquireDoc,
  releaseDoc,
  getDocForPath,
  hasDocForPath,
  pathForDoc,
  syncDoc,
  normalizePath,
  registeredPaths,
  type DocEntry
} from './docRegistry'

export { rememberCursor, recallCursor, forgetCursor, type CursorPosition } from './cursorMemory'

export {
  languageIdFromPath,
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
  type SearchMatchCount,
  type SearchQueryPatch,
  type SearchQuerySpec
} from './search'

export {
  readEditorSettings,
  displayExtensions,
  behaviorExtensions,
  wrapExtensions,
  type EditorSettings
} from './settingsExtensions'
