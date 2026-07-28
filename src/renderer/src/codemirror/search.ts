/**
 * Headless search — CodeMirror's search *state*, Kleron's search *chrome*.
 *
 * `@codemirror/search` bundles two things that are worth separating: a query
 * model (the `SearchQuery`, the match highlighting, `findNext`/`replaceAll`)
 * which is good, and a panel of raw `<input>`/`<button>` DOM which looks
 * nothing like the rest of the app. Re-implementing the first would be silly;
 * skinning the second only ever gets us an approximation, because the controls
 * are browser defaults rather than Nuxt UI components.
 *
 * So we keep the model and replace the chrome. `headlessSearch` installs the
 * search extension with a `createPanel` that returns an empty, hidden element —
 * the panel is "open" as far as the state field is concerned, which is what
 * `searchHighlighter` keys its decorations off, but it draws nothing and steals
 * no focus (`openSearchPanel` only focuses a `[main-field]` child, and there
 * isn't one). The visible UI is `EditorFindWidget.vue`, floating over the
 * editor instead of a bar that shoves the document down.
 *
 * Surfaces that want the widget provide `editorOverlay`; surfaces that don't
 * (diff panes) fall through to CodeMirror's own panel, which is still themed by
 * `theme/chrome.ts`.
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

// ---------------------------------------------------------------------------
// The headless panel
// ---------------------------------------------------------------------------

function headlessPanel(): Panel {
  const dom = document.createElement('div')
  dom.className = 'cm-headlessSearchPanel'
  return { dom, top: true }
}

/**
 * The search extension with its DOM removed. `.cm-panels` is hidden rather than
 * left empty because the container still paints the 1px separator the chrome
 * theme gives it, which would read as a stray rule above the first line.
 */
export const headlessSearch: Extension = [
  search({ createPanel: headlessPanel }),
  EditorView.theme({ '.cm-panels': { display: 'none' } })
]

// ---------------------------------------------------------------------------
// The bridge to the Vue chrome
// ---------------------------------------------------------------------------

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
   * Present a list to choose from — LSP references and document symbols
   * (WS15-6). Same division of labour as the two above: the command decides
   * what goes in the list, the surface decides what it looks like.
   */
  openQuickPick: (request: QuickPickRequest) => void
  /**
   * A transient message with nowhere better to go — "No definition found".
   * Routed through the surface rather than a toast because this module is
   * plain TypeScript and the toast composable is a renderer auto-import.
   */
  notify: (message: string) => void
}

/**
 * Provided by the editing surface that renders the widgets. Same shape as
 * `formatDocumentHandler`: the registry owns the command and its keybinding,
 * the surface owns the UI, and a view without a provider reports the command as
 * unhandled so the caller can fall back.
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

    // Snapshot first: opening the panel runs CodeMirror's `defaultQuery`, which
    // rebuilds the query from the selection and drops the replace text on the
    // floor — so reopening find would silently clear a replacement the user had
    // typed. Highlighting is gated on the panel being open, which is why it has
    // to open at all.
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

// ---------------------------------------------------------------------------
// Query manipulation
// ---------------------------------------------------------------------------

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

/** Merge `patch` into the live query and dispatch it. */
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
 * Counting matches is ours to do — CodeMirror tracks the query but never the
 * match total, so "3 of 17" means walking the document. `MATCH_LIMIT` keeps a
 * one-character query in a 50k-line file from freezing the frame; past it the
 * widget shows "500+" rather than a wrong number.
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

// ---------------------------------------------------------------------------
// Actions the widget drives
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Go to line
// ---------------------------------------------------------------------------

/** `120`, `120:8`, `+20`, `-20` — the notation CodeMirror's own panel accepts. */
const LINE_SPEC = /^([+-])?(\d+)(?::(\d+))?$/

/**
 * Document offset `spec` points at, or null when it does not parse. Relative
 * specs resolve against the caret, and out-of-range lines clamp rather than
 * fail — typing `9` on the way to `900` should preview the last line, not
 * blank out.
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
