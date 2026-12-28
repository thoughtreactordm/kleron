/**
 * Keeps CodeMirror's search model and replaces its DOM panel with an empty hidden one, so
 * EditorFindWidget.vue draws the UI. Surfaces without `editorOverlay` (diff panes) fall back to
 * CodeMirror's own panel, themed by theme/chrome.ts.
 */

import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  gotoLine,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  setSearchQuery
} from '@codemirror/search'
import { EditorSelection, Facet, type Extension } from '@codemirror/state'
import { EditorView, type Panel } from '@codemirror/view'

function headlessPanel(): Panel {
  const dom = document.createElement('div')
  dom.className = 'cm-headlessSearchPanel'
  return { dom, top: true }
}

/**
 * `.cm-panels` is hidden rather than left empty because the container still paints the 1px
 * separator from the chrome theme, which would read as a stray rule above the first line.
 */
export const headlessSearch: Extension = [
  search({ createPanel: headlessPanel }),
  EditorView.theme({ '.cm-panels': { display: 'none' } })
]

/** One row in a quick pick — a reference, a document symbol. */
export interface QuickPickItem {
  id: string
  label: string
  /** Dimmed trailing context: a container path, or a file location. */
  description?: string
  /** A line of source, shown under the label. */
  detail?: string
  icon?: string
  /** Indentation depth, so a symbol tree does not flatten into a list. */
  depth?: number
}

export interface QuickPickRequest {
  title: string
  placeholder: string
  items: QuickPickItem[]
  /** Shown in place of the list when nothing matches the filter. */
  emptyMessage: string
  /** Commit. The surface closes itself afterwards. */
  onPick: (item: QuickPickItem) => void
}

export interface EditorOverlayHandlers {
  /** Reveal the find widget, optionally with the replace row expanded. */
  openFind: (options: { replace: boolean }) => void
  /** Reveal the go-to-line dialog. */
  openGotoLine: () => void
  /**
   * Present a list to choose from, such as LSP references and document symbols. The command
   * decides what goes in the list, and the surface decides what it looks like.
   */
  openQuickPick: (request: QuickPickRequest) => void
  /**
   * A transient message with nowhere better to go, such as "No definition found". Routed through
   * the surface rather than a toast because this module is plain TypeScript and the toast
   * composable is a renderer auto-import.
   */
  notify: (message: string) => void
}

/**
 * Provided by the editing surface that renders the widgets. A view without a provider reports the
 * command as unhandled so the caller can fall back. The registry owns the command and its
 * keybinding, as with `formatDocumentHandler`.
 */
export const editorOverlay = Facet.define<EditorOverlayHandlers, EditorOverlayHandlers | null>({
  combine: (values) => values[0] ?? null
})

/**
 * Seed the query from the selection, the way every editor does — select a word,
 * hit find, and the word is already in the box. Multi-line selections are left
 * alone: they mean "search within this", not "search for this".
 */
function selectionSeed(view: EditorView): string | null {
  const { from, to } = view.state.selection.main
  if (from === to || to - from > 200) return null
  const text = view.state.sliceDoc(from, to)
  return text.includes('\n') ? null : text
}

/** Command factory for `editor.find` / `editor.replace`. */
export function openFindOverlay(replace: boolean) {
  return (view: EditorView): boolean => {
    const handlers = view.state.facet(editorOverlay)
    if (!handlers) return openSearchPanel(view)

    // Snapshot first: opening the panel runs CodeMirror's `defaultQuery`, which rebuilds the query
    // from the selection and drops the replace text, so reopening find would silently clear a
    // typed replacement. Highlighting only runs while the panel is open, so it must open.
    const previous = readSearchQuery(view)
    const seed = selectionSeed(view)
    openSearchPanel(view)
    applySearchQuery(view, {
      search: seed || previous.search,
      replace: previous.replace
    })
    handlers.openFind({ replace })
    return true
  }
}

/** Command for `editor.gotoLine`. */
export function openGotoLineOverlay(view: EditorView): boolean {
  const handlers = view.state.facet(editorOverlay)
  if (!handlers) return gotoLine(view)
  handlers.openGotoLine()
  return true
}

export interface SearchQueryPatch {
  search?: string
  replace?: string
  caseSensitive?: boolean
  regexp?: boolean
  wholeWord?: boolean
}

export interface SearchQuerySpec {
  search: string
  replace: string
  caseSensitive: boolean
  regexp: boolean
  wholeWord: boolean
  /** False when `regexp` is on and the pattern does not compile. */
  valid: boolean
}

export function readSearchQuery(view: EditorView): SearchQuerySpec {
  const query = getSearchQuery(view.state)
  return {
    search: query.search,
    replace: query.replace,
    caseSensitive: query.caseSensitive,
    regexp: query.regexp,
    wholeWord: query.wholeWord,
    valid: query.valid
  }
}

export function applySearchQuery(view: EditorView, patch: SearchQueryPatch): SearchQuerySpec {
  const current = getSearchQuery(view.state)
  const next = new SearchQuery({
    search: patch.search ?? current.search,
    replace: patch.replace ?? current.replace,
    caseSensitive: patch.caseSensitive ?? current.caseSensitive,
    regexp: patch.regexp ?? current.regexp,
    wholeWord: patch.wholeWord ?? current.wholeWord
  })
  view.dispatch({ effects: setSearchQuery.of(next) })
  return {
    search: next.search,
    replace: next.replace,
    caseSensitive: next.caseSensitive,
    regexp: next.regexp,
    wholeWord: next.wholeWord,
    valid: next.valid
  }
}

/**
 * CodeMirror tracks the query but never the match total, so counting walks the document.
 * `MATCH_LIMIT` keeps a one-character query in a 50k-line file from freezing the frame; past it
 * the widget shows '500+' rather than a wrong number.
 */
const MATCH_LIMIT = 500

export interface SearchMatchCount {
  total: number
  /** 1-based index of the match the selection currently sits on, else 0. */
  current: number
  /** True when counting stopped at `MATCH_LIMIT`. */
  capped: boolean
}

export function countMatches(view: EditorView): SearchMatchCount {
  const empty: SearchMatchCount = { total: 0, current: 0, capped: false }
  const query = getSearchQuery(view.state)
  if (!query.valid) return empty

  const { from, to } = view.state.selection.main
  const cursor = query.getCursor(view.state)
  let total = 0
  let current = 0

  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    total += 1
    if (next.value.from === from && next.value.to === to) current = total
    if (total >= MATCH_LIMIT) return { total, current, capped: true }
  }
  return { total, current, capped: false }
}

export const searchActions = {
  findNext,
  findPrevious,
  replaceNext,
  replaceAll,
  /** Close the headless panel too, so match highlighting goes away with it. */
  close(view: EditorView): void {
    closeSearchPanel(view)
    view.focus()
  }
}

/** `120`, `120:8`, `+20`, `-20` — the notation CodeMirror's own panel accepts. */
const LINE_SPEC = /^([+-])?(\d+)(?::(\d+))?$/

/**
 * Document offset `spec` points at, or null when it does not parse. Relative specs resolve against
 * the caret. Out-of-range lines clamp rather than fail, so typing `9` on the way to `900` previews
 * the last line instead of blanking out.
 */
export function resolveLinePosition(view: EditorView, spec: string): number | null {
  const match = LINE_SPEC.exec(spec.trim())
  if (!match) return null

  const [, sign, lineText, columnText] = match
  const { state } = view
  const requested = Number(lineText)
  const origin = state.doc.lineAt(state.selection.main.head).number
  const target = sign === '+' ? origin + requested : sign === '-' ? origin - requested : requested

  const line = state.doc.line(Math.max(1, Math.min(state.doc.lines, target)))
  const column = columnText ? Number(columnText) : 1
  return Math.min(line.to, line.from + Math.max(0, column - 1))
}

/** Move the caret to `spec` and focus the editor. */
export function jumpToLine(view: EditorView, spec: string): boolean {
  const pos = resolveLinePosition(view, spec)
  if (pos === null) return false

  view.dispatch({
    selection: EditorSelection.cursor(pos),
    effects: EditorView.scrollIntoView(pos, { y: 'center' })
  })
  view.focus()
  return true
}

/**
 * Scroll `spec` into view without touching the selection, so the widget can
 * show where you are about to land while you are still typing. Dismissing
 * restores the scroll position, which is why this must not move the caret.
 */
export function previewLine(view: EditorView, spec: string): boolean {
  const pos = resolveLinePosition(view, spec)
  if (pos === null) return false
  view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) })
  return true
}
