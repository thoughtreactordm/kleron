/**
 * Completion source composition. Sources come from `languageData`, so grammar packages add their
 * own and app sources layer on top; `override` would throw the language's sources away. The LSP
 * source arrives through `extraSources`.
 */

import { autocompletion, completeAnyWord, type CompletionSource } from '@codemirror/autocomplete'
import { EditorState, type Extension } from '@codemirror/state'

export interface CompletionConfig {
  /** Include the buffer-word source (`editor.wordBasedSuggestions`). */
  wordBased: boolean
  /** Open the popup while typing (`editor.quickSuggestions`). */
  activateOnTyping: boolean
  /**
   * Lets a source's trigger characters open the popup (`editor.suggestOnTriggerCharacters`). Core
   * CodeMirror has no such concept, so the LSP source reads the setting itself, against the
   * characters its server advertised.
   */
  suggestOnTriggerCharacters?: boolean
  /** Sources contributed by the LSP, wiki and snippet features. */
  extraSources?: CompletionSource[]
}

/** The app-level sources for a config, in priority order. */
export function buildCompletionSources(config: CompletionConfig): CompletionSource[] {
  const sources: CompletionSource[] = [...(config.extraSources ?? [])]
  if (config.wordBased) sources.push(completeAnyWord)
  return sources
}

/**
 * `defaultKeymap` is off on purpose: `settingsExtensions.ts` builds the completion keymap, so
 * `editor.acceptSuggestionOnEnter` and `editor.tabCompletion` can add or remove individual
 * bindings.
 */
export function completionExtensions(config: CompletionConfig): Extension {
  const sources = buildCompletionSources(config)

  return [
    autocompletion({
      defaultKeymap: false,
      activateOnTyping: config.activateOnTyping,
      closeOnBlur: true
    }),
    // One language-data entry *per source*: `languageDataAt` reads the
    // `autocomplete` property off each object it collects, and that property is
    // either a single source function or a list of literal completions — an
    // array of source functions would be misread as completion objects.
    EditorState.languageData.of(() => sources.map((source) => ({ autocomplete: source })))
  ]
}

// Ghost-text contract, not implemented (an extension point only). Hosts debounce requests
// (provider `debounceMs`, default 300ms), keep one in-flight request per view and abort the
// previous one, drop suggestions whose docVersion is stale, and never await `provide` on the
// typing path.

export interface GhostTextContext {
  /** Full document text at request time. */
  text: string
  /** Caret offset into `text`. */
  pos: number
  /** Absolute path of the file, when the doc is file-backed. */
  path: string | null
  /** Language id resolved by `languages.ts`. */
  languageId: string
  /**
   * Monotonic document version at request time. The host drops any suggestion
   * whose version no longer matches the live state.
   */
  docVersion: number
}

export interface GhostTextSuggestion {
  /** Text to insert at `GhostTextContext.pos` if accepted. */
  insertText: string
  /** Optional replacement range, defaulting to a pure insertion at `pos`. */
  range?: { from: number; to: number }
}

export interface GhostTextProvider {
  /** Stable id — used for settings toggles and telemetry. */
  id: string
  /** Quiet period before a request is issued. Defaults to 300ms. */
  debounceMs?: number
  /**
   * Produce a suggestion, or null when there is nothing useful to offer.
   * Must abort promptly when `signal` fires.
   */
  provide(context: GhostTextContext, signal: AbortSignal): Promise<GhostTextSuggestion | null>
}
