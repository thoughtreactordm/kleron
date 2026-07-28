/**
 * `editor.*` settings → CodeMirror extensions.
 *
 * Settings are read once into a flat, already-normalised snapshot
 * (`readEditorSettings`) and then split across the compartment clusters
 * `createEditor` reconfigures independently: **display**, **behavior** and
 * **wrap**. Nothing here recreates a view.
 *
 * Normalisation matters because the schema is still Monaco-shaped on this card
 * (spec §5 defers the prune to WS15-9): Monaco's four-state
 * `autoClosingBrackets` collapses to a boolean, `renderWhitespace: 'boundary'`
 * becomes `'trailing'`, and the keys marked *Cut* in the spec — `minimap`,
 * `stickyScroll`, `theme`, `mouseWheelZoom`, `smoothScrolling`, `cursorStyle`,
 * `bracketPairColorization`, `guides.bracketPairs`, `linkedEditing`,
 * `formatOnType`, `snippetSuggestions` — are read by nobody. `inlayHints` and
 * `parameterHints` stay unread even now that the LSP layer exists: CodeMirror
 * ships neither, so both are custom widget work the spec defers.
 *
 * The `editor.lsp.*` cluster lives here too, because completion and hover are
 * settings-driven and belong in a compartment that can reconfigure without
 * rebuilding the view. Document sync does not — `createEditor` owns that.
 */

import {
  acceptCompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap
} from '@codemirror/autocomplete'
import { indentWithTab } from '@codemirror/commands'
import { bracketMatching, codeFolding, foldGutter, indentUnit } from '@codemirror/language'
import { EditorState, Prec, type Extension } from '@codemirror/state'
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightTrailingWhitespace,
  highlightWhitespace,
  keymap,
  lineNumbers,
  scrollPastEnd
} from '@codemirror/view'
import { indentationMarkers } from '@replit/codemirror-indentation-markers'
import { useSettingsStore } from '@renderer/stores/settings'
import { completionExtensions } from './completion'
import { lspCompletionSource, lspInteractionExtensions } from './lsp/client'

/** Normalised view of every `editor.*` key CodeMirror actually consumes. */
export interface EditorSettings {
  fontFamily: string
  fontSize: number
  fontLigatures: boolean
  /** 0 = derive from font size; < 8 = multiplier; otherwise pixels. */
  lineHeight: number
  paddingTop: number
  paddingBottom: number

  tabSize: number
  insertSpaces: boolean
  wordWrap: boolean

  lineNumbers: 'on' | 'off' | 'relative'
  folding: boolean
  renderLineHighlight: 'none' | 'gutter' | 'line' | 'all'
  renderWhitespace: 'none' | 'trailing' | 'all'
  scrollPastEnd: boolean
  indentationGuides: boolean
  cursorBlink: boolean

  matchBrackets: boolean
  autoClosingPairs: boolean

  quickSuggestions: boolean
  suggestOnTriggerCharacters: boolean
  acceptSuggestionOnEnter: boolean
  tabCompletion: boolean
  wordBasedSuggestions: boolean

  hoverEnabled: boolean
  hoverDelay: number

  /** Master switch — off means no LSP completion source and no LSP hover. */
  lspEnabled: boolean
  /** Ask the server for completions (`editor.lsp.completions`). */
  lspCompletions: boolean
  /** Ask the server for hover documentation (`editor.lsp.hover`). */
  lspHover: boolean
}

/**
 * Read and normalise the current settings. Reactive — call inside a `computed`
 * to track changes.
 */
export function readEditorSettings(): EditorSettings {
  const settings = useSettingsStore()
  const get = settings.get

  // Monaco's `boundary` has no CM equivalent; the spec folds it into `trailing`.
  const whitespace = get('editor.renderWhitespace')

  return {
    fontFamily: get('editor.fontFamily'),
    fontSize: get('editor.fontSize'),
    fontLigatures: get('editor.fontLigatures'),
    lineHeight: get('editor.lineHeight'),
    paddingTop: get('editor.padding.top'),
    paddingBottom: get('editor.padding.bottom'),

    tabSize: get('editor.tabSize'),
    insertSpaces: get('editor.insertSpaces'),
    // CM has no bounded wrap; the spec drops that state.
    wordWrap: get('editor.wordWrap') !== 'off',

    lineNumbers: get('editor.lineNumbers'),
    folding: get('editor.folding'),
    renderLineHighlight: get('editor.renderLineHighlight'),
    renderWhitespace: whitespace === 'boundary' ? 'trailing' : whitespace,
    scrollPastEnd: get('editor.scrollBeyondLastLine'),
    indentationGuides: get('editor.guides.indentation'),
    cursorBlink: get('editor.cursorBlinking') !== 'solid',

    matchBrackets: get('editor.matchBrackets') !== 'never',
    autoClosingPairs:
      get('editor.autoClosingBrackets') !== 'never' || get('editor.autoClosingQuotes') !== 'never',

    quickSuggestions: get('editor.quickSuggestions'),
    suggestOnTriggerCharacters: get('editor.suggestOnTriggerCharacters'),
    acceptSuggestionOnEnter: get('editor.acceptSuggestionOnEnter') !== 'off',
    tabCompletion: get('editor.tabCompletion') !== 'off',
    wordBasedSuggestions: get('editor.wordBasedSuggestions') !== 'off',

    hoverEnabled: get('editor.hover.enabled'),
    hoverDelay: get('editor.hover.delay'),

    lspEnabled: get('editor.lsp.enabled'),
    lspCompletions: get('editor.lsp.completions'),
    lspHover: get('editor.lsp.hover')
  }
}

/** CSS `line-height` for the Monaco-shaped `editor.lineHeight` value. */
function lineHeightCss(lineHeight: number): string {
  if (lineHeight <= 0) return '1.5'
  return lineHeight < 8 ? String(lineHeight) : `${lineHeight}px`
}

/** Relative line numbers: distance from the cursor line, absolute on it. */
function relativeLineNumbers(): Extension {
  return lineNumbers({
    formatNumber: (lineNo, state) => {
      const cursorLine = state.doc.lineAt(state.selection.main.head).number
      if (lineNo === cursorLine) return String(lineNo)
      return String(Math.abs(lineNo - cursorLine))
    }
  })
}

/**
 * Font, gutters, whitespace, cursor — everything that changes how the editor
 * *looks* without changing how it edits. Colours are not here; they belong to
 * the theme compartment (WS15-2).
 */
export function displayExtensions(s: EditorSettings): Extension {
  const extensions: Extension[] = [
    EditorView.theme({
      '&': { fontSize: `${s.fontSize}px` },
      '.cm-scroller': {
        fontFamily: s.fontFamily,
        lineHeight: lineHeightCss(s.lineHeight),
        fontVariantLigatures: s.fontLigatures ? 'normal' : 'none'
      },
      '.cm-content': {
        paddingTop: `${s.paddingTop}px`,
        paddingBottom: `${s.paddingBottom}px`
      }
    }),
    drawSelection({ cursorBlinkRate: s.cursorBlink ? 1200 : 0 })
  ]

  if (s.lineNumbers === 'on') extensions.push(lineNumbers())
  else if (s.lineNumbers === 'relative') extensions.push(relativeLineNumbers())

  if (s.folding) extensions.push(codeFolding(), foldGutter())

  if (s.renderLineHighlight === 'line' || s.renderLineHighlight === 'all')
    extensions.push(highlightActiveLine())
  if (s.renderLineHighlight === 'gutter' || s.renderLineHighlight === 'all')
    extensions.push(highlightActiveLineGutter())

  if (s.renderWhitespace === 'all') extensions.push(highlightWhitespace())
  else if (s.renderWhitespace === 'trailing') extensions.push(highlightTrailingWhitespace())

  if (s.scrollPastEnd) extensions.push(scrollPastEnd())
  if (s.indentationGuides) extensions.push(indentationMarkers({ hideFirstIndent: true }))

  return extensions
}

/**
 * Indentation, bracket handling and the completion cluster — everything that
 * changes how the editor *behaves* while typing.
 */
export function behaviorExtensions(s: EditorSettings): Extension {
  const extensions: Extension[] = [
    EditorState.tabSize.of(s.tabSize),
    indentUnit.of(s.insertSpaces ? ' '.repeat(s.tabSize) : '\t'),
    completionExtensions({
      wordBased: s.wordBasedSuggestions,
      activateOnTyping: s.quickSuggestions,
      suggestOnTriggerCharacters: s.suggestOnTriggerCharacters,
      // The source is a no-op in a view with no `lspDocument` facet, so it can
      // be listed unconditionally — this cluster only decides whether the LSP
      // layer is *asked*, not whether the view is file-backed.
      extraSources: s.lspEnabled && s.lspCompletions ? [lspCompletionSource] : []
    }),
    // Hover lives here rather than with the document sync so `editor.hover.*`
    // reconfigures it in place instead of rebuilding the view.
    lspInteractionExtensions({
      enabled: s.lspEnabled,
      hover: s.hoverEnabled && s.lspHover,
      hoverDelay: s.hoverDelay
    })
  ]

  if (s.matchBrackets) extensions.push(bracketMatching())
  if (s.autoClosingPairs) extensions.push(closeBrackets(), keymap.of(closeBracketsKeymap))

  // Completion bindings are assembled by hand so Enter/Tab can be toggled.
  // `acceptCompletion` returns false when no popup is open, so both fall
  // through to the default keymap's newline / indent commands.
  const completionBindings = completionKeymap.filter(
    (binding) => binding.key !== 'Enter' || s.acceptSuggestionOnEnter
  )
  extensions.push(
    Prec.highest(
      keymap.of([
        ...completionBindings,
        ...(s.tabCompletion ? [{ key: 'Tab', run: acceptCompletion }] : [])
      ])
    )
  )

  // Tab indents the selection only when it is not claimed by completion.
  if (!s.tabCompletion) extensions.push(keymap.of([indentWithTab]))

  return extensions
}

/** Line wrapping — its own compartment because it is toggled on its own. */
export function wrapExtensions(s: EditorSettings): Extension {
  return s.wordWrap ? EditorView.lineWrapping : []
}

/**
 * Cluster identity keys. `createEditor` watches these strings so a settings
 * change only reconfigures the compartment it actually affects.
 */
export function displayKey(s: EditorSettings): string {
  return [
    s.fontFamily,
    s.fontSize,
    s.fontLigatures,
    s.lineHeight,
    s.paddingTop,
    s.paddingBottom,
    s.lineNumbers,
    s.folding,
    s.renderLineHighlight,
    s.renderWhitespace,
    s.scrollPastEnd,
    s.indentationGuides,
    s.cursorBlink
  ].join('|')
}

export function behaviorKey(s: EditorSettings): string {
  return [
    s.tabSize,
    s.insertSpaces,
    s.matchBrackets,
    s.autoClosingPairs,
    s.quickSuggestions,
    s.suggestOnTriggerCharacters,
    s.acceptSuggestionOnEnter,
    s.tabCompletion,
    s.wordBasedSuggestions,
    s.hoverEnabled,
    s.hoverDelay,
    s.lspEnabled,
    s.lspCompletions,
    s.lspHover
  ].join('|')
}
