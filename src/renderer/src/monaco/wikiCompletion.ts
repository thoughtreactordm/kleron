// ---------------------------------------------------------------------------
// Monaco `[[` wikilink completion provider (B3)
// ---------------------------------------------------------------------------
// A single, module-registered CompletionItemProvider for the `markdown`
// language. Monaco providers are GLOBAL per language, so the provide-fn must
// early-return for any model whose URI is not under the wiki vault
// (`.kleron/wiki/`) or the board (`.kleron/board/`) — otherwise it would offer
// wikilink completions in unrelated markdown files (e.g. MarkdownPanel).
//
// Trigger: the `[` character (so the second `[` of `[[` fires it) plus the
// usual invoke paths. On a `[[<query>` prefix it suggests every wiki doc + card
// from the renderer index mirror, inserting Obsidian-valid
// `[[<name>|<title>]]` alias syntax with the closing `]]` and correct
// prefix-range replacement.
//
// The pure prefix/insert/filter logic lives in wikiCompletionMatching.ts (no
// monaco import) so it can be unit-tested in a node environment.
// ---------------------------------------------------------------------------

import * as monaco from 'monaco-editor'
import { pathForUri } from './modelRegistry'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'
import {
  isVaultPath,
  matchWikilinkPrefix,
  buildInsertText,
  filterEntries
} from './wikiCompletionMatching'

let registered = false

/**
 * Register the markdown `[[` completion provider exactly once. Safe to call on
 * every WikiEditView mount — subsequent calls are no-ops.
 */
export function registerWikiCompletion(): void {
  if (registered) return
  registered = true

  const index = useWikiIndex()

  monaco.languages.registerCompletionItemProvider('markdown', {
    triggerCharacters: ['['],
    provideCompletionItems(model, position) {
      // Global provider guard — only fire inside the vault / board.
      if (!isVaultPath(pathForUri(model.uri))) return { suggestions: [] }

      const lineText = model.getValueInRange({
        startLineNumber: position.lineNumber,
        startColumn: 1,
        endLineNumber: position.lineNumber,
        endColumn: position.column
      })

      const match = matchWikilinkPrefix(lineText)
      if (!match) return { suggestions: [] }

      const range = new monaco.Range(
        position.lineNumber,
        match.bracketColumn,
        position.lineNumber,
        position.column
      )

      const suggestions = filterEntries(
        index.entries.value,
        match.query
      ).map<monaco.languages.CompletionItem>((entry) => ({
        label: entry.title || entry.name,
        kind:
          entry.kind === 'card'
            ? monaco.languages.CompletionItemKind.Reference
            : monaco.languages.CompletionItemKind.File,
        detail: entry.kind === 'card' ? 'Board card' : 'Wiki doc',
        // Sort key keeps wiki docs above cards; secondary sort by name.
        sortText: `${entry.kind === 'wiki' ? '0' : '1'}${entry.name}`,
        filterText: `${entry.name} ${entry.title}`,
        insertText: buildInsertText(entry),
        range
      }))

      return { suggestions }
    }
  })
}
