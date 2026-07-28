/**
 * Completion source composition.
 *
 * CodeMirror collects completion sources from `languageData`, which means the
 * grammar packages contribute their own (CSS properties, HTML tags, …) and the
 * app layers extra sources on top by adding another `languageData` provider —
 * rather than `override`, which would throw the language's own sources away.
 *
 * The word source is built in; the LSP source (WS15-6) arrives through
 * `extraSources`, which is also where wikilinks (WS15-7, porting
 * `monaco/wikiCompletionMatching.ts` as-is) and snippets will slot in without
 * touching this module's shape.
 */

import { autocompletion, completeAnyWord, type CompletionSource } from '@codemirror/autocomplete'
import { EditorState, type Extension } from '@codemirror/state'

export interface CompletionConfig {
  /** Include the buffer-word source (`editor.wordBasedSuggestions`). */
  wordBased: boolean
  /** Open the popup while typing (`editor.quickSuggestions`). */
  activateOnTyping: boolean
  /**
   * Whether a source's trigger characters (`.`, `<`, …) may open the popup on
   * their own (`editor.suggestOnTriggerCharacters`). Core CodeMirror has no
   * trigger-character concept — sources decide for themselves whether to return
   * results at a given position — so this is not consumed here; the LSP source
   * reads the setting itself, against the character list its server advertised.
   */
  suggestOnTriggerCharacters?: boolean
  /** Sources contributed by later cards (LSP, wiki, snippets). */
  extraSources?: CompletionSource[]
}

/** The app-level sources for a config, in priority order. */
export function buildCompletionSources(config: CompletionConfig): CompletionSource[] {
  const sources: CompletionSource[] = [...(config.extraSources ?? [])]
  if (config.wordBased) sources.push(completeAnyWord)
  return sources
}

/**
 * Autocomplete extension for a config.
 *
 * `defaultKeymap` is off on purpose: `settingsExtensions.ts` builds the
 * completion keymap itself so `editor.acceptSuggestionOnEnter` and
 * `editor.tabCompletion` can add/remove individual bindings.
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

// ── Ghost-text provider contract (extension point — not implemented) ────────
//
// AI inline completion is deliberately *not* built on this branch (spec §2:
// "extension point only"). What follows is the contract a future provider —
// most likely an ollama delegate — must satisfy, so the implementing card can
// drop in without renegotiating the shape.
//
// Lifecycle expected of the host extension that drives a provider:
//
//   1. **Debounce.** After a document or selection change, wait
//      `debounceMs` (provider-supplied, default 300ms) of quiet before calling
//      `provide`. Never fire on every keystroke.
//   2. **Single flight + cancel.** At most one in-flight request per view. A
//      new request aborts the previous one via its `AbortSignal`; providers
//      must honour the signal and reject/resolve promptly rather than
//      completing work whose result is already stale.
//   3. **Staleness check.** Before rendering, compare `context.docVersion`
//      against the view's current state; a suggestion computed against an older
//      document is dropped, not patched.
//   4. **Non-blocking.** `provide` is fully async and must never be awaited on
//      the typing path. A provider that throws or times out is logged and
//      ignored — ghost text is never allowed to break editing.
//   5. **Explicit acceptance.** Suggestions render as a widget decoration only;
//      they never enter the document until the user accepts (Tab by default,
//      through the command registry in WS15-4), and any other keypress
//      dismisses them.

/** Where the caret sits when a suggestion is requested. */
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
