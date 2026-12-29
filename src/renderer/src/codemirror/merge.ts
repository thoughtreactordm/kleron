/**
 * Merge/diff editor behind DiffTab.vue. A decided chunk stops being highlighted in both modes, so
 * "no chunks left" is what `isReviewed` reads. Split mode has no accept or reject, so both are
 * cross-pane copies. Panes never call acquireDoc, keeping half-reviewed text out of docRegistry.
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
import { docToFileText } from './docRegistry'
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
   * Renders one per-chunk control so the buttons can be app components. Unified mode only: the
   * side-by-side revert column recreates its buttons on every measure with no removal hook, so
   * anything needing teardown would leak.
   */
  mergeControl?: (type: 'accept' | 'reject', action: (e: MouseEvent) => void) => HTMLElement
  onModifiedChange?: (content: string) => void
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
 * Diffing a large agent payload is the perf risk, so the scan is capped twice: scanLimit bounds
 * the expensive treatment per range, and timeout bounds wall-clock time. Past either, the package
 * falls back to a coarser diff: chunks stay correct, just less aligned.
 */
const DIFF_CONFIG = { scanLimit: 500, timeout: 1000 }

/**
 * Above this many lines, unchanged stretches collapse to a clickable band. Small diffs stay fully
 * readable, since collapsing costs readability when the whole file already fits in a few screens.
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
 * The chunk containing the position, or the next one after it. Falling forward means a first
 * toolbar click, with the caret at offset 0, resolves the first change instead of doing nothing.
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

function createUnifiedMerge(
  options: CreateMergeEditorOptions,
  languageId: LanguageId
): MergeHandle {
  const readOnly = options.readOnly ?? false
  let handle: EditorHandle | null = null
  // The modified text as last given, for its line endings.
  let modifiedSource = options.modified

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
        // allowInlineDiffs stays off. It suppresses a deleted chunk's content but keeps its
        // container, which holds the Accept and Reject buttons, leaving a button row with no box
        // floating over the next line.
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
    onChange: (doc) => options.onModifiedChange?.(docToFileText(doc, modifiedSource))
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
    getModified: () => docToFileText(view.state.doc, modifiedSource),
    getOriginal: () => getOriginalDoc(view.state).toString(),
    setModified(content: string): void {
      modifiedSource = content
      if (docToFileText(view.state.doc, content) === content) return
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
 * Acts only on the chunk under the cursor, falling forward to the next one (see chunkNear), so the
 * toolbar buttons work before the reviewer has clicked into the document.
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

function createSplitMerge(options: CreateMergeEditorOptions, languageId: LanguageId): MergeHandle {
  const readOnly = options.readOnly ?? false

  let merge: MergeView | null = null
  // The modified text as last given, for its line endings.
  let modifiedSource = options.modified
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
        if (update.docChanged) {
          options.onModifiedChange?.(docToFileText(update.state.doc, modifiedSource))
        }
        if (update.docChanged || update.selectionSet || update.transactions.length) notify()
      }),
      options.extensions ?? []
    ]
  })

  merge = new MergeView({
    a: { doc: options.original, extensions: originalFoundation.extensions },
    b: { doc: options.modified, extensions: modifiedFoundation.extensions },
    parent: options.parent,
    // The button between the panes copies the original over the modified, which is a revert. There
    // is no B-to-A control: the original is a baseline the reviewer reads, not a document they
    // author.
    revertControls: readOnly ? undefined : 'a-to-b',
    gutter: true,
    highlightChanges: true,
    collapseUnchanged: collapseFor(options.original, options.modified),
    diffConfig: DIFF_CONFIG
  })

  originalFoundation.attach(merge.a)
  modifiedFoundation.attach(merge.b)

  // The MergeView is height auto so its editors can grow to the same height, and the wrapper
  // scrolls. This cannot live in the chrome theme: EditorView.theme only reaches inside
  // .cm-editor, and .cm-mergeView is its parent.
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
   * Copies one chunk between panes, matching MergeView's own revert quirks. It defaults to the one
   * at the modified pane's cursor, which navigation and the counter follow too. The range stops
   * one character short of to, since that newline belongs to the next line, and the line break is
   * re-added only when the destination is not at document end.
   */
  function copyChunk(
    direction: 'a-to-b' | 'b-to-a',
    chunk = merge && chunkNear(merge.chunks, merge.b.state.selection.main.head, 'b')
  ): boolean {
    if (!merge || !chunk) return false
    const toB = direction === 'a-to-b'
    const source = toB ? merge.a : merge.b
    const dest = toB ? merge.b : merge.a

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
      if (!copyChunk(direction, merge.chunks[0])) break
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
    getModified: () => docToFileText(merge!.b.state.doc, modifiedSource),
    getOriginal: () => merge!.a.state.doc.toString(),
    setModified(content: string): void {
      modifiedSource = content
      const view = merge!.b
      if (docToFileText(view.state.doc, content) === content) return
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
