/**
 * `EditorView` factory.
 *
 * Every editing surface in Kleron (CodeTab, DiffTab, the wiki MarkdownEditor)
 * is built from this one function. Three things it guarantees:
 *
 *   - **Settings never recreate the view.** Each settings cluster owns a
 *     `Compartment`; a change dispatches `Compartment.reconfigure` and the view,
 *     its history, selection and scroll position all survive. Watchers are keyed
 *     on cluster identity strings so changing the font does not rebuild the
 *     completion keymap.
 *   - **Documents come from the registry.** Pass a `path` and the view is backed
 *     by `docRegistry`, with refcounted lifetime and reopen-without-reload;
 *     pass raw `doc` text for scratch buffers that own nothing.
 *   - **It measures itself.** CodeMirror has no `automaticLayout`, and Dockview
 *     resizes panels without firing `window.resize`, so a `ResizeObserver` on
 *     the parent drives `requestMeasure`.
 *
 * The theme compartment is fed by `theme/registry.ts`: the view registers its
 * compartment on creation and picks up the stored theme immediately, so an
 * editor opened after an appearance change is correct on its first frame rather
 * than flashing a default.
 */

import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import { foldKeymap, indentOnInput } from '@codemirror/language'
import { lintKeymap } from '@codemirror/lint'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension, type Text } from '@codemirror/state'
import {
  crosshairCursor,
  dropCursor,
  EditorView,
  highlightSpecialChars,
  keymap,
  rectangularSelection
} from '@codemirror/view'
import { computed, effectScope, watch } from 'vue'
import { editorCommandKeymap } from './commandRegistry'
import { acquireDoc, releaseDoc, syncDoc } from './docRegistry'
import { languageIdFromPath, loadLanguage, type LanguageId } from './languages'
import { currentEditorTheme, registerEditorView, unregisterEditorView } from './theme/registry'
import {
  behaviorExtensions,
  behaviorKey,
  displayExtensions,
  displayKey,
  readEditorSettings,
  wrapExtensions
} from './settingsExtensions'

/**
 * Fill the parent element and scroll internally.
 *
 * CodeMirror's base theme gives `.cm-scroller` `height: 100%` but leaves
 * `.cm-editor` at `height: auto`, so out of the box the editor grows to the
 * full document height, the scroller's percentage height resolves against that,
 * and a long file simply overflows its panel with nothing to scroll. Pinning
 * the editor to the parent is what turns the scroller on. The base theme also
 * only sets `overflow-x`, so the vertical axis is ours to declare.
 *
 * This is layout rather than appearance, which is why it lives here and not in
 * the chrome theme — it must not be rebuilt when the palette changes.
 */
const layoutTheme = EditorView.theme({
  '&': { height: '100%', maxHeight: '100%' },
  '.cm-scroller': { overflowY: 'auto' }
})

export interface CreateEditorOptions {
  /** Element the view mounts into. */
  parent: HTMLElement
  /**
   * Absolute path of the file being edited. When present the document is
   * acquired from (and released back to) `docRegistry`.
   */
  path?: string
  /**
   * Initial content. For a registry-backed editor this only seeds a document
   * that does not exist yet — an open buffer with unsaved edits wins.
   */
  doc?: string
  /** Force a language instead of detecting it from `path`. */
  languageId?: LanguageId
  /** Render the content read-only (diff panes, previews). */
  readOnly?: boolean
  /**
   * Caret to open on, as document offsets. Seeded into the initial state rather
   * than dispatched afterwards, so the view never renders at 0:0 first. Offsets
   * are clamped: a remembered position may outlive an edit that shortened the
   * file. Scrolling it into view is the caller's job — the view has not measured
   * anything yet at this point.
   */
  selection?: { anchor: number; head: number }
  /** Extra extensions from the calling surface (diff chunks, wiki completion…). */
  extensions?: Extension
  /** Fired after any document change, with the new document. */
  onChange?: (doc: Text, view: EditorView) => void
}

export interface EditorHandle {
  readonly view: EditorView
  /** Normalised registry path, or null for a scratch buffer. */
  readonly path: string | null
  /** Language currently loaded into the language compartment. */
  readonly languageId: LanguageId
  /** Swap the language, loading its grammar on demand. */
  setLanguage(id: LanguageId): Promise<void>
  /** Replace the whole document (external reload, revert). */
  setDoc(content: string): void
  /** Current document as a string. */
  getValue(): string
  /** Tear down watchers, the observer, the view, and the registry hold. */
  destroy(): void
}

export function createEditor(options: CreateEditorOptions): EditorHandle {
  const path = options.path ?? null
  const entry = path ? acquireDoc(path, options.doc ?? '', options.languageId) : null

  const displayCompartment = new Compartment()
  const behaviorCompartment = new Compartment()
  const wrapCompartment = new Compartment()
  const languageCompartment = new Compartment()
  const themeCompartment = new Compartment()

  const scope = effectScope(true)
  const settings = scope.run(() => computed(readEditorSettings))!
  const initial = settings.value

  let languageId: LanguageId =
    options.languageId ?? entry?.languageId ?? (path ? languageIdFromPath(path) : 'plaintext')

  const initialDoc = entry ? entry.doc : (options.doc ?? '')
  // `Text` and `string` both report length in characters.
  const clamp = (offset: number): number => Math.min(Math.max(offset, 0), initialDoc.length)

  const state = EditorState.create({
    doc: initialDoc,
    selection: options.selection
      ? { anchor: clamp(options.selection.anchor), head: clamp(options.selection.head) }
      : undefined,
    extensions: [
      // ── Fixed base ───────────────────────────────────────────────────────
      layoutTheme,
      history(),
      highlightSpecialChars(),
      dropCursor(),
      rectangularSelection(),
      crosshairCursor(),
      indentOnInput(),
      highlightSelectionMatches(),
      EditorState.allowMultipleSelections.of(true),
      keymap.of([
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        ...foldKeymap,
        ...lintKeymap
      ]),
      // Above the stock keymaps (Prec.high) so a registry entry can override a
      // CodeMirror default rather than merely restate it.
      editorCommandKeymap(),
      EditorState.readOnly.of(options.readOnly ?? false),
      EditorView.editable.of(!options.readOnly),

      // ── Settings clusters ────────────────────────────────────────────────
      displayCompartment.of(displayExtensions(initial)),
      behaviorCompartment.of(behaviorExtensions(initial)),
      wrapCompartment.of(wrapExtensions(initial)),

      // ── Language (async) and theme (WS15-2) slots ────────────────────────
      languageCompartment.of([]),
      themeCompartment.of(currentEditorTheme()),

      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        if (path) syncDoc(path, update.state.doc)
        options.onChange?.(update.state.doc, update.view)
      }),

      options.extensions ?? []
    ]
  })

  const view = new EditorView({ state, parent: options.parent })
  registerEditorView(view, themeCompartment)

  let destroyed = false

  // ── Language loading ───────────────────────────────────────────────────────
  async function applyLanguage(id: LanguageId): Promise<void> {
    const extension = await loadLanguage(id)
    // The tab may have closed, or another `setLanguage` may have won, while the
    // grammar chunk was in flight.
    if (destroyed || id !== languageId) return
    view.dispatch({ effects: languageCompartment.reconfigure(extension) })
  }
  void applyLanguage(languageId)

  // ── Settings reconfiguration ───────────────────────────────────────────────
  scope.run(() => {
    watch(
      () => displayKey(settings.value),
      () =>
        view.dispatch({
          effects: displayCompartment.reconfigure(displayExtensions(settings.value))
        })
    )
    watch(
      () => behaviorKey(settings.value),
      () =>
        view.dispatch({
          effects: behaviorCompartment.reconfigure(behaviorExtensions(settings.value))
        })
    )
    watch(
      () => settings.value.wordWrap,
      () => view.dispatch({ effects: wrapCompartment.reconfigure(wrapExtensions(settings.value)) })
    )
  })

  // ── Layout ─────────────────────────────────────────────────────────────────
  // CodeMirror has no `automaticLayout`; panels resize without a window event.
  const observer = new ResizeObserver(() => view.requestMeasure())
  observer.observe(options.parent)

  return {
    view,
    path: entry?.path ?? null,
    get languageId() {
      return languageId
    },
    async setLanguage(id: LanguageId): Promise<void> {
      languageId = id
      await applyLanguage(id)
    },
    setDoc(content: string): void {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content }
      })
    },
    getValue(): string {
      return view.state.doc.toString()
    },
    destroy(): void {
      if (destroyed) return
      destroyed = true
      observer.disconnect()
      scope.stop()
      unregisterEditorView(view)
      view.destroy()
      if (path) releaseDoc(path)
    }
  }
}
