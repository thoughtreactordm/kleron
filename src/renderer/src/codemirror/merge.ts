/**
 * Merge/diff editor factory — the engine behind `DiffTab.vue`.
 *
 * `@codemirror/merge` ships two genuinely different renderers and this module
 * hides that seam behind one handle:
 *
 *   - **unified** — an ordinary `EditorView` holding the *modified* document,
 *     with `unifiedMergeView()` painting the original in as widgets. Accept and
 *     reject are first-class here (`acceptChunk`/`rejectChunk`).
 *   - **split** — a `MergeView`, which builds its own two `EditorView`s and
 *     keeps them vertically aligned. It has no accept/reject; it only offers
 *     inline revert buttons, so both operations are implemented here as the
 *     cross-pane copies they actually are.
 *
 * In both modes the *outcome* of the two verbs is identical, which is the point
 * of the abstraction:
 *
 *   - **accept** — the chunk resolves in favour of the modified text.
 *   - **revert** — the chunk resolves in favour of the original text.
 *
 * and in both cases the chunk stops being highlighted, so "no chunks left"
 * means "every change has been decided on". That is what the review layer keys
 * `isReviewed` off.
 *
 * ### Documents are scratch buffers, not registry docs
 *
 * A diff pane deliberately does not `acquireDoc`. `docRegistry` is a
 * reopen-without-reload cache keyed by path; feeding half-reviewed diff text
 * into it would mean the next plain open of that file starts from a buffer the
 * user never saved. Writing to disk is explicit here (`DiffTab`'s apply
 * action), so the cache stays a picture of what the *editor* holds.
 */

import {
  type Chunk,
  MergeView,
  acceptChunk,
  getChunks,
  getOriginalDoc,
  goToNextChunk,
  goToPreviousChunk,
  originalDocChangeEffect,
  rejectChunk,
  unifiedMergeView
} from '@codemirror/merge'
import { ChangeSet, type Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { createEditor, editorFoundation, type EditorHandle } from './createEditor'
import { languageIdFromPath, type LanguageId } from './languages'

export type DiffLayout = 'unified' | 'split'

export interface DiffChunkState {
  /** Chunks still unresolved. */
  total: number
  /** 1-based index of the chunk under the cursor, or 0 when it is outside one. */
  current: number
}

export interface CreateMergeEditorOptions {
  parent: HTMLElement
  original: string
  modified: string
  layout: DiffLayout
  /** Path the diff is *about*. Used only to detect the grammar. */
  path?: string
  languageId?: LanguageId
  /** View-only: the modified side is not editable and chunks cannot be resolved. */
  readOnly?: boolean
  /** Extra extensions installed into every pane (the `diffActions` facet). */
  extensions?: Extension
  /**
   * Render one per-chunk control, so the buttons can be app components rather
   * than the package's bare `<button>`s. Returns the element to place in the
   * chunk's control row; `action` is already wired to accept/revert that chunk
   * and already calls `preventDefault`.
   *
   * Unified mode only — the side-by-side revert column recreates its buttons on
   * every viewport measure with no removal hook, so anything needing teardown
   * would leak there.
   */
  mergeControl?: (type: 'accept' | 'reject', action: (e: MouseEvent) => void) => HTMLElement
  /** Fired when the modified document changes, for whatever reason. */
  onModifiedChange?: (content: string) => void
  /** Fired whenever the chunk count or the cursor's chunk changes. */
  onChunkState?: (state: DiffChunkState) => void
}

export interface MergeHandle {
  readonly layout: DiffLayout
  /** The modified pane — the focus target and what registry commands run against. */
  readonly view: EditorView
  /** The original pane. Split mode only; unified paints the original as widgets. */
  readonly originalView: EditorView | null
  getModified(): string
  /** The original *as it currently stands* — accepting a chunk advances it. */
  getOriginal(): string
  setModified(content: string): void
  setOriginal(content: string): void
  chunkState(): DiffChunkState
  setLanguage(id: LanguageId): Promise<void>
  accept(): boolean
  revert(): boolean
  acceptAll(): boolean
  revertAll(): boolean
  goToNext(): boolean
  goToPrev(): boolean
  focus(): void
  destroy(): void
}

/**
 * Diffing a 5000-line agent payload with the precise algorithm is the perf risk
 * the spec flagged, so the scan is bounded twice: `scanLimit` caps how much of
 * a range gets the expensive treatment, `timeout` caps wall-clock. Past either,
 * the package falls back to a coarser diff — chunks stay correct, they are just
 * less tightly aligned.
 */
const DIFF_CONFIG = { scanLimit: 500, timeout: 1000 }

/**
 * Above this many lines, unchanged stretches collapse to a clickable band.
 *
 * Small diffs stay fully readable (which is what the previous diff view did), and
 * large ones stop rendering thousands of untouched lines the reviewer scrolled
 * past anyway. The threshold is on the larger side because collapsing is a
 * readability *cost* when the whole file already fits in a few screens.
 */
const COLLAPSE_LINE_THRESHOLD = 400
const COLLAPSE_CONFIG = { margin: 4, minSize: 8 }

export function collapseFor(
  original: string,
  modified: string
): { margin: number; minSize: number } | undefined {
  const lines = Math.max(countLines(original), countLines(modified))
  return lines > COLLAPSE_LINE_THRESHOLD ? COLLAPSE_CONFIG : undefined
}

function countLines(text: string): number {
  let count = 1
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) count++
  return count
}

/**
 * The chunk a position sits in, or the next one after it.
 *
 * "Next one after it" matters for the toolbar: a reviewer who has not clicked
 * into the document yet has the cursor at offset 0, and an accept button that
 * did nothing there would read as broken. Falling forward makes the first click
 * resolve the first change, which is what the button looks like it does.
 */
export function chunkNear(chunks: readonly Chunk[], pos: number, side: 'a' | 'b'): Chunk | null {
  let following: Chunk | null = null
  for (const chunk of chunks) {
    const from = side === 'a' ? chunk.fromA : chunk.fromB
    const to = side === 'a' ? chunk.endA : chunk.endB
    if (pos >= from && pos <= to) return chunk
    if (following === null && from > pos) following = chunk
  }
  return following
}

export function indexOfChunkAt(chunks: readonly Chunk[], pos: number, side: 'a' | 'b'): number {
  for (let i = 0; i < chunks.length; i++) {
    const from = side === 'a' ? chunks[i].fromA : chunks[i].fromB
    const to = side === 'a' ? chunks[i].endA : chunks[i].endB
    if (pos >= from && pos <= to) return i + 1
  }
  return 0
}

/** A whole-document changeset, for pushing a new original/modified in from the store. */
function replaceAll(length: number, insert: string): ChangeSet {
  return ChangeSet.of({ from: 0, to: length, insert }, length)
}

export function createMergeEditor(options: CreateMergeEditorOptions): MergeHandle {
  const languageId =
    options.languageId ?? (options.path ? languageIdFromPath(options.path) : 'plaintext')

  return options.layout === 'split'
    ? createSplitMerge(options, languageId)
    : createUnifiedMerge(options, languageId)
}

// ── Unified ──────────────────────────────────────────────────────────────────

function createUnifiedMerge(
  options: CreateMergeEditorOptions,
  languageId: LanguageId
): MergeHandle {
  const readOnly = options.readOnly ?? false
  let handle: EditorHandle | null = null

  const notify = (): void => {
    if (!handle || !options.onChunkState) return
    options.onChunkState(unifiedChunkState(handle.view))
  }

  handle = createEditor({
    parent: options.parent,
    doc: options.modified,
    languageId,
    readOnly,
    extensions: [
      unifiedMergeView({
        original: options.original,
        gutter: true,
        highlightChanges: true,
        // Hidden when the tab is view-only: a control that cannot act is worse
        // than no control. Otherwise the caller's renderer if it supplied one,
        // falling back to the package's plain buttons.
        mergeControls: readOnly ? false : (options.mergeControl ?? true),
        // `allowInlineDiffs` stays off (the package default). It renders a
        // single-token change inline instead of as a deleted/inserted pair,
        // which reads better — but it does that by suppressing the deleted
        // chunk's *content* while still emitting its container, and that
        // container is what holds the Accept/Reject buttons. The result is a
        // button row with no box, floating over the next line. Readability is
        // not worth unusable controls.
        collapseUnchanged: collapseFor(options.original, options.modified),
        diffConfig: DIFF_CONFIG
      }),
      // Accepting a chunk changes the *original*, not the document, so the
      // count has to react to any transaction rather than just `docChanged`.
      EditorView.updateListener.of((update) => {
        if (update.docChanged || update.selectionSet || update.transactions.length) notify()
      }),
      options.extensions ?? []
    ],
    onChange: (doc) => options.onModifiedChange?.(doc.toString())
  })

  const view = handle.view

  function resolveEvery(action: (view: EditorView, pos: number) => boolean): boolean {
    let acted = false
    // Bounded: every successful call removes a chunk, so this terminates on its
    // own — the guard is only there so a package change cannot hang the UI.
    for (let guard = 0; guard < 5000; guard++) {
      const chunks = getChunks(view.state)?.chunks
      if (!chunks || chunks.length === 0) break
      if (!action(view, chunks[0].fromB)) break
      acted = true
    }
    return acted
  }

  return {
    layout: 'unified',
    view,
    originalView: null,
    getModified: () => view.state.doc.toString(),
    getOriginal: () => getOriginalDoc(view.state).toString(),
    setModified(content: string): void {
      if (view.state.doc.toString() === content) return
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } })
    },
    setOriginal(content: string): void {
      const current = getOriginalDoc(view.state)
      if (current.toString() === content) return
      const changes = replaceAll(current.length, content)
      view.dispatch({ effects: originalDocChangeEffect(view.state, changes) })
    },
    chunkState: () => unifiedChunkState(view),
    setLanguage: (id) => handle!.setLanguage(id),
    accept: () => acceptAtCursor(view, acceptChunk),
    revert: () => acceptAtCursor(view, rejectChunk),
    acceptAll: () => resolveEvery(acceptChunk),
    revertAll: () => resolveEvery(rejectChunk),
    goToNext: () => goToNextChunk({ state: view.state, dispatch: (tr) => view.dispatch(tr) }),
    goToPrev: () => goToPreviousChunk({ state: view.state, dispatch: (tr) => view.dispatch(tr) }),
    focus: () => view.focus(),
    destroy: () => handle?.destroy()
  }
}

/**
 * `acceptChunk`/`rejectChunk` only act on the chunk strictly under the cursor.
 * Falling forward to the next chunk (see `chunkNear`) is what makes the toolbar
 * buttons work before the reviewer has clicked into the document.
 */
function acceptAtCursor(
  view: EditorView,
  action: (view: EditorView, pos?: number) => boolean
): boolean {
  const chunks = getChunks(view.state)?.chunks ?? []
  const chunk = chunkNear(chunks, view.state.selection.main.head, 'b')
  if (!chunk) return false
  return action(view, chunk.fromB)
}

function unifiedChunkState(view: EditorView): DiffChunkState {
  const chunks = getChunks(view.state)?.chunks ?? []
  return {
    total: chunks.length,
    current: indexOfChunkAt(chunks, view.state.selection.main.head, 'b')
  }
}

// ── Side-by-side ─────────────────────────────────────────────────────────────

function createSplitMerge(options: CreateMergeEditorOptions, languageId: LanguageId): MergeHandle {
  const readOnly = options.readOnly ?? false

  let merge: MergeView | null = null
  const notify = (): void => {
    if (merge && options.onChunkState) options.onChunkState(splitChunkState(merge))
  }

  // `fill: false` because a MergeView sizes its editors to their content and
  // scrolls the wrapper — see `editorFoundation`.
  const originalFoundation = editorFoundation({
    languageId,
    readOnly: true,
    fill: false,
    extensions: options.extensions ?? []
  })
  const modifiedFoundation = editorFoundation({
    languageId,
    readOnly,
    fill: false,
    extensions: [
      EditorView.updateListener.of((update) => {
        if (update.docChanged) options.onModifiedChange?.(update.state.doc.toString())
        if (update.docChanged || update.selectionSet || update.transactions.length) notify()
      }),
      options.extensions ?? []
    ]
  })

  merge = new MergeView({
    a: { doc: options.original, extensions: originalFoundation.extensions },
    b: { doc: options.modified, extensions: modifiedFoundation.extensions },
    parent: options.parent,
    // A→B: the button between the panes pushes the original over the modified,
    // i.e. reverts. There is no B→A control because the original is a baseline
    // the reviewer reads, not a document they author.
    revertControls: readOnly ? undefined : 'a-to-b',
    gutter: true,
    highlightChanges: true,
    collapseUnchanged: collapseFor(options.original, options.modified),
    diffConfig: DIFF_CONFIG
  })

  originalFoundation.attach(merge.a)
  modifiedFoundation.attach(merge.b)

  // The merge view is `height: auto` by design so the two editors can grow to
  // the same height; the wrapper is what scrolls. This cannot live in the
  // chrome theme — `EditorView.theme` can only reach inside `.cm-editor`, and
  // `.cm-mergeView` is its parent.
  merge.dom.style.height = '100%'
  merge.dom.style.overflow = 'auto'

  // MergeView recomputes its alignment spacers from its dispatch hook, so a
  // panel resize with no editing leaves them stale. An empty transaction is the
  // only public way back in; one per frame keeps it cheap.
  let measureQueued = false
  const observer = new ResizeObserver(() => {
    if (measureQueued || !merge) return
    measureQueued = true
    requestAnimationFrame(() => {
      measureQueued = false
      merge?.b.dispatch({})
    })
  })
  observer.observe(options.parent)

  /**
   * Copy one chunk from one pane to the other. This is `MergeView`'s own revert
   * logic, generalised to run in either direction and driven from the cursor
   * instead of a click — including its two quirks: the copied range stops one
   * character short of `to` (that character is the trailing newline, which
   * belongs to the *next* line) and the line break is re-added only when the
   * destination is not the end of the document.
   */
  function copyChunk(direction: 'a-to-b' | 'b-to-a'): boolean {
    if (!merge) return false
    const toB = direction === 'a-to-b'
    const source = toB ? merge.a : merge.b
    const dest = toB ? merge.b : merge.a
    const chunk = chunkNear(merge.chunks, dest.state.selection.main.head, toB ? 'b' : 'a')
    if (!chunk) return false

    const [srcFrom, srcTo, destFrom, destTo] = toB
      ? [chunk.fromA, chunk.toA, chunk.fromB, chunk.toB]
      : [chunk.fromB, chunk.toB, chunk.fromA, chunk.toA]

    let insert = source.state.sliceDoc(srcFrom, Math.max(srcFrom, srcTo - 1))
    if (srcFrom !== srcTo && destTo <= dest.state.doc.length) insert += source.state.lineBreak

    dest.dispatch({
      changes: { from: destFrom, to: Math.min(dest.state.doc.length, destTo), insert },
      userEvent: toB ? 'revert' : 'accept'
    })
    return true
  }

  function copyEvery(direction: 'a-to-b' | 'b-to-a'): boolean {
    if (!merge) return false
    let acted = false
    for (let guard = 0; guard < 5000; guard++) {
      if (merge.chunks.length === 0) break
      // Aim at the first remaining chunk rather than the cursor, so the loop
      // walks the document instead of re-resolving whatever is under the caret.
      const chunk = merge.chunks[0]
      const dest = direction === 'a-to-b' ? merge.b : merge.a
      dest.dispatch({
        selection: {
          anchor: Math.min(
            direction === 'a-to-b' ? chunk.fromB : chunk.fromA,
            dest.state.doc.length
          )
        }
      })
      if (!copyChunk(direction)) break
      acted = true
    }
    return acted
  }

  return {
    layout: 'split',
    get view() {
      return merge!.b
    },
    get originalView() {
      return merge!.a
    },
    getModified: () => merge!.b.state.doc.toString(),
    getOriginal: () => merge!.a.state.doc.toString(),
    setModified(content: string): void {
      const view = merge!.b
      if (view.state.doc.toString() === content) return
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } })
    },
    setOriginal(content: string): void {
      const view = merge!.a
      if (view.state.doc.toString() === content) return
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } })
    },
    chunkState: () => splitChunkState(merge!),
    async setLanguage(id: LanguageId): Promise<void> {
      await Promise.all([originalFoundation.setLanguage(id), modifiedFoundation.setLanguage(id)])
    },
    // Accept keeps the modified text, which in a two-pane view means writing it
    // over the baseline; revert is the mirror image. Either way the chunk goes.
    accept: () => copyChunk('b-to-a'),
    revert: () => copyChunk('a-to-b'),
    acceptAll: () => copyEvery('b-to-a'),
    revertAll: () => copyEvery('a-to-b'),
    goToNext: () =>
      goToNextChunk({ state: merge!.b.state, dispatch: (tr) => merge!.b.dispatch(tr) }),
    goToPrev: () =>
      goToPreviousChunk({ state: merge!.b.state, dispatch: (tr) => merge!.b.dispatch(tr) }),
    focus: () => merge!.b.focus(),
    destroy(): void {
      observer.disconnect()
      originalFoundation.destroy()
      modifiedFoundation.destroy()
      merge?.destroy()
      merge = null
    }
  }
}

function splitChunkState(merge: MergeView): DiffChunkState {
  return {
    total: merge.chunks.length,
    current: indexOfChunkAt(merge.chunks, merge.b.state.selection.main.head, 'b')
  }
}
