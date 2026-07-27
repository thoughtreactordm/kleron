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
 * The theme compartment is a deliberate placeholder: it currently holds
 * CodeMirror's stock highlight style, and WS15-2 swaps in the match-UI chrome
 * plus the curated syntax palettes without touching this file.
 */

import { history, historyKeymap, defaultKeymap } from '@codemirror/commands'
import {
  defaultHighlightStyle,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting
} from '@codemirror/language'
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
import { acquireDoc, releaseDoc, syncDoc } from './docRegistry'
import { languageIdFromPath, loadLanguage, type LanguageId } from './languages'
import {
  behaviorExtensions,
  behaviorKey,
  displayExtensions,
  displayKey,
  readEditorSettings,
  wrapExtensions
} from './settingsExtensions'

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

  const state = EditorState.create({
    doc: entry ? entry.doc : (options.doc ?? ''),
    extensions: [
      // ── Fixed base ───────────────────────────────────────────────────────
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
      EditorState.readOnly.of(options.readOnly ?? false),
      EditorView.editable.of(!options.readOnly),

      // ── Settings clusters ────────────────────────────────────────────────
      displayCompartment.of(displayExtensions(initial)),
      behaviorCompartment.of(behaviorExtensions(initial)),
      wrapCompartment.of(wrapExtensions(initial)),

      // ── Language (async) and theme (WS15-2) slots ────────────────────────
      languageCompartment.of([]),
      themeCompartment.of(syntaxHighlighting(defaultHighlightStyle, { fallback: true })),

      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        if (path) syncDoc(path, update.state.doc)
        options.onChange?.(update.state.doc, update.view)
      }),

      options.extensions ?? []
    ]
  })

  const view = new EditorView({ state, parent: options.parent })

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
      view.destroy()
      if (path) releaseDoc(path)
    }
  }
}
