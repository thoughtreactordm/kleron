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
  readEditorSettings,
  displayExtensions,
  behaviorExtensions,
  wrapExtensions,
  type EditorSettings
} from './settingsExtensions'
