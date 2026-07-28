/**
 * `[[` wikilink completion.
 *
 * The CodeMirror half of what the previous engine's wiki completion provider
 * used to do. All the matching, filtering and insert-text logic still lives in
 * `wikiCompletionMatching.ts` — this module is only the adapter between that
 * pure logic and CodeMirror's completion protocol.
 *
 * Two things differ from the old provider, both because CodeMirror has no
 * equivalent concept:
 *
 *   - **The vault guard is per-view, not global.** The old engine registered one
 *     provider for the `markdown` language and re-checked `isVaultPath` against
 *     the model URI on every request. Here the extension is handed to the one
 *     view that wants it, so it carries a path getter and guards against that.
 *   - **`[[` opens the popup explicitly.** The old provider had
 *     `triggerCharacters: ['[']`
 *     with `suggestOnTriggerCharacters` hardcoded on for the wiki editor, so the
 *     list appeared whether or not `editor.quickSuggestions` was set. CodeMirror
 *     sources have no trigger characters — a source is simply asked, or not,
 *     depending on `activateOnTyping` — so the trigger is reproduced with an
 *     update listener that calls `startCompletion` on the second bracket.
 */

import {
  startCompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource
} from '@codemirror/autocomplete'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { WikiIndexEntry } from '@shared/wiki'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import {
  buildInsertText,
  filterEntries,
  isVaultPath,
  matchWikilinkPrefix
} from './wikiCompletionMatching'

/**
 * Wiki docs above board cards, then by filename — the order the old provider's
 * `sortText` (`'0'|'1'` + name) produced. CodeMirror keeps an unfiltered
 * result's options in the order the source returned them, so the sort has to
 * happen here rather than through per-option scores.
 */
function byKindThenName(a: WikiIndexEntry, b: WikiIndexEntry): number {
  if (a.kind !== b.kind) return a.kind === 'wiki' ? -1 : 1
  return a.name.localeCompare(b.name)
}

function toCompletion(entry: WikiIndexEntry): Completion {
  const insert = buildInsertText(entry)

  return {
    label: entry.title || entry.name,
    detail: entry.kind === 'card' ? 'Board card' : 'Wiki doc',
    // CodeMirror's icon set has no file/reference member to map the old
    // `File`/`Reference` kinds onto; `detail` carries the distinction instead.
    type: 'text',
    apply: (view, _completion, from, to) => {
      // `closeBrackets` auto-closed the pair as it was typed, so the caret
      // usually sits in `[[|]]` and the insert text brings its own `]]`.
      // Swallowing the trailing pair is what stops an accepted completion from
      // leaving `[[doc|Doc]]]]` behind.
      const trailing = view.state.sliceDoc(to, Math.min(to + 2, view.state.doc.length)) === ']]'
      const end = trailing ? to + 2 : to

      view.dispatch({
        changes: { from, to: end, insert },
        selection: { anchor: from + insert.length },
        userEvent: 'input.complete'
      })
    }
  }
}

/**
 * Completion source over the wiki index, active only inside the vault / board.
 *
 * `getPath` is read per request rather than captured, so a view whose file is
 * assigned after mount (a brand-new wiki doc gets its path on first save) picks
 * the completion up without being rebuilt.
 */
export function wikiCompletionSource(getPath: () => string): CompletionSource {
  const index = useWikiIndex()

  return (context: CompletionContext): CompletionResult | null => {
    if (!isVaultPath(getPath())) return null

    const line = context.state.doc.lineAt(context.pos)
    const match = matchWikilinkPrefix(context.state.sliceDoc(line.from, context.pos))
    if (!match) return null

    // `filterEntries` hands back the store's own array for an empty query —
    // copy before sorting so the index mirror is not reordered underneath its
    // other consumers.
    const options = [...filterEntries(index.entries.value, match.query)]
      .sort(byKindThenName)
      .map(toCompletion)
    if (!options.length) return null

    return {
      // The replacement covers the `[[` itself, so the insert text can be the
      // complete link. `bracketColumn` is 1-based; the doc offset is not.
      from: line.from + match.bracketColumn - 1,
      to: context.pos,
      options,
      // The text CodeMirror would score against starts with `[[`, which matches
      // no title — and `filterEntries` has already narrowed the list, in the
      // order we want it shown.
      filter: false
    }
  }
}

/**
 * Open the popup as soon as `[[` is typed, regardless of
 * `editor.quickSuggestions` — see the module header.
 */
const openOnDoubleBracket = EditorView.updateListener.of((update) => {
  if (!update.docChanged) return
  // Typing only. A `[[` that arrives by paste, undo or a completion of its own
  // should not pop the list open.
  if (!update.transactions.some((tr) => tr.isUserEvent('input.type'))) return

  const { main } = update.state.selection
  if (!main.empty || main.head < 2) return
  if (update.state.sliceDoc(main.head - 2, main.head) !== '[[') return

  startCompletion(update.view)
})

/**
 * Wikilink completion for one editor view. Pass the getter for the file the
 * view is editing; outside the vault the source stays silent.
 */
export function wikiCompletion(getPath: () => string): Extension {
  // Built once: `languageData` is queried on every completion pass, and a fresh
  // source each time would both re-enter `useWikiIndex` outside a component
  // setup and defeat CodeMirror's per-source result tracking.
  const source = wikiCompletionSource(getPath)

  // One `languageData` entry per source, matching `completion.ts`: the
  // `autocomplete` property is read off each collected object, so a list of
  // sources here would be misread as a list of literal completions.
  return [EditorState.languageData.of(() => [{ autocomplete: source }]), openOnDoubleBracket]
}
