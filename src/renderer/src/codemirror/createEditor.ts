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
 *
 * `editorFoundation` splits those guarantees away from view *construction*,
 * because `MergeView` (WS15-5) builds its own two `EditorView`s from
 * `EditorStateConfig`s and will not accept a view we made. A foundation hands
 * out extensions first and is `attach`ed to whatever view ends up owning them,
 * so a diff pane gets the same settings clusters, theme wiring and language
 * loading as a normal tab instead of a hand-copied subset.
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
import {
  editorCommandKeymap,
  editorShortcutOverridesKey,
  filterUnmanagedStockKeymap
} from './commandRegistry'
import { acquireDoc, releaseDoc, syncDoc } from './docRegistry'
import {
  languageIdFromPath,
  loadLanguage,
  lspLanguageIdFromPath,
  type LanguageId
} from './languages'
import { lspExtensions } from './lsp/client'
import { getSettingsFilePath, useSettingsStore } from '@renderer/stores/settings'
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

/**
 * Centre a `y: 'center'` scroll inside the editor's own scroller, and nowhere else.
 *
 * When the scroller can't travel the whole way (a line near the end of the
 * file), CodeMirror goes on centring the line in every overflowing ancestor —
 * `overflow: hidden` panel wrappers included. Those scroll anyway, sliding the
 * tab strip out of view, and nothing can scroll them back. Horizontally this
 * does what CodeMirror's `nearest` would, clear of the gutter.
 */
const centerWithinScroller = EditorView.scrollHandler.of((view, range, { y, xMargin }) => {
  if (y !== 'center') return false
  const rect = view.coordsAtPos(range.head, range.assoc || (range.head > range.anchor ? -1 : 1))
  if (!rect) return false
  const scroller = view.scrollDOM
  const box = scroller.getBoundingClientRect()
  let marginLeft = 0
  let marginRight = 0
  for (const margins of view.state.facet(EditorView.scrollMargins)) {
    const m = margins(view)
    marginLeft = Math.max(marginLeft, m?.left ?? 0)
    marginRight = Math.max(marginRight, m?.right ?? 0)
  }
  const left = box.left + marginLeft + xMargin
  const right = box.left + scroller.clientWidth - marginRight - xMargin
  scroller.scrollTop += (rect.top + rect.bottom) / 2 - (box.top + scroller.clientHeight / 2)
  if (rect.left < left) scroller.scrollLeft -= left - rect.left
  else if (rect.right > right) scroller.scrollLeft += rect.right - right
  return true
})

export interface EditorFoundationOptions {
  /** Grammar to load into the language compartment. */
  languageId: LanguageId
  /** Render the content read-only (diff originals, previews). */
  readOnly?: boolean
  /**
   * Pin the view to its parent's height and scroll internally (the default).
   *
   * Merge panes set this to false: a `MergeView` sizes both editors to their
   * content and scrolls the `.cm-mergeView` wrapper instead, which is what
   * keeps the two sides vertically aligned.
   */
  fill?: boolean
  /** Accessible name of the editable content (WS49-3); defaults to "Code editor". */
  label?: string
  /** Extra extensions from the calling surface. */
  extensions?: Extension
}

export interface EditorFoundation {
  /** Hand these to `EditorState.create`. */
  readonly extensions: Extension
  /** Language currently loaded into the language compartment. */
  readonly languageId: LanguageId
  /**
   * Bind the foundation to the view that was built from its extensions: starts
   * the grammar load, the settings watchers and the theme registration. Pass
   * `parent` to also drive `requestMeasure` from a `ResizeObserver`.
   */
  attach(view: EditorView, parent?: HTMLElement): void
  /** Swap the language, loading its grammar on demand. */
  setLanguage(id: LanguageId): Promise<void>
  /** Tear down watchers, the observer and the theme registration. */
  destroy(): void
}

/**
 * The settings/theme/language machinery of an editor, minus the view.
 *
 * Everything here is view-agnostic on purpose — see the module header. A caller
 * builds its own `EditorView` (or lets `MergeView` build one) from
 * `extensions`, then calls `attach`.
 */
export function editorFoundation(options: EditorFoundationOptions): EditorFoundation {
  const displayCompartment = new Compartment()
  const behaviorCompartment = new Compartment()
  const wrapCompartment = new Compartment()
  const keymapCompartment = new Compartment()
  const languageCompartment = new Compartment()
  const themeCompartment = new Compartment()

  const scope = effectScope(true)
  const settings = scope.run(() => computed(readEditorSettings))!
  const shortcutOverrides = scope.run(() =>
    computed(() => (useSettingsStore().get('shortcuts') as Record<string, string>) ?? {})
  )!
  const initial = settings.value

  let languageId = options.languageId
  let view: EditorView | null = null
  let observer: ResizeObserver | null = null
  let destroyed = false

  const extensions: Extension = [
    // ── Fixed base ─────────────────────────────────────────────────────────
    options.fill === false ? [] : [layoutTheme, centerWithinScroller],
    history(),
    highlightSpecialChars(),
    dropCursor(),
    rectangularSelection(),
    crosshairCursor(),
    // Alt is the multi-cursor modifier, not Ctrl/Cmd — those now navigate
    // (`lsp/clickToDefinition`), and Alt already owned the drag half of the
    // gesture through `rectangularSelection` above. So Alt-click adds a cursor
    // and Alt-drag adds a column of them, which is one coherent rule rather
    // than two modifiers that each do half of multi-cursor.
    //
    // The cost, and it is not avoidable: an Alt-drag now *adds* its rectangle
    // to whatever was selected where stock CodeMirror replaced it.
    // `MouseSelection` reads this facet once, at mousedown, so a click and the
    // drag that starts with the same event cannot answer it differently.
    EditorView.clickAddsSelectionRange.of((event) => event.altKey),
    indentOnInput(),
    highlightSelectionMatches(),
    EditorState.allowMultipleSelections.of(true),
    keymap.of(
      filterUnmanagedStockKeymap([
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        ...foldKeymap,
        ...lintKeymap
      ])
    ),
    // Above the stock keymaps (Prec.high) and reconfigurable when user shortcut
    // overrides change in Settings → Keyboard Shortcuts.
    keymapCompartment.of(editorCommandKeymap(shortcutOverrides.value)),
    EditorState.readOnly.of(options.readOnly ?? false),
    EditorView.editable.of(!options.readOnly),
    // `.cm-content` is a role="textbox"; without a name a screen reader
    // announces only "edit text". The explicit tabindex keeps a read-only
    // editor (contenteditable=false) reachable for keyboard scrolling, and lets
    // axe see the scroller has focusable content (scrollable-region-focusable);
    // an editable one is a tab stop either way.
    EditorView.contentAttributes.of({
      'aria-label': options.label ?? 'Code editor',
      tabindex: '0'
    }),

    // ── Settings clusters ──────────────────────────────────────────────────
    displayCompartment.of(displayExtensions(initial)),
    behaviorCompartment.of(behaviorExtensions(initial)),
    wrapCompartment.of(wrapExtensions(initial)),

    // ── Language (async) and theme slots ───────────────────────────────────
    languageCompartment.of([]),
    themeCompartment.of(currentEditorTheme()),

    options.extensions ?? []
  ]

  async function applyLanguage(id: LanguageId): Promise<void> {
    const extension = await loadLanguage(id)
    // The tab may have closed, or another `setLanguage` may have won, while the
    // grammar chunk was in flight.
    if (destroyed || !view || id !== languageId) return
    view.dispatch({ effects: languageCompartment.reconfigure(extension) })
  }

  return {
    extensions,
    get languageId() {
      return languageId
    },

    attach(target: EditorView, parent?: HTMLElement): void {
      view = target
      registerEditorView(target, themeCompartment)
      void applyLanguage(languageId)

      scope.run(() => {
        watch(
          () => displayKey(settings.value),
          () =>
            target.dispatch({
              effects: displayCompartment.reconfigure(displayExtensions(settings.value))
            })
        )
        watch(
          () => behaviorKey(settings.value),
          () =>
            target.dispatch({
              effects: behaviorCompartment.reconfigure(behaviorExtensions(settings.value))
            })
        )
        watch(
          () => settings.value.wordWrap,
          () =>
            target.dispatch({
              effects: wrapCompartment.reconfigure(wrapExtensions(settings.value))
            })
        )
        watch(
          () => editorShortcutOverridesKey(shortcutOverrides.value),
          () =>
            target.dispatch({
              effects: keymapCompartment.reconfigure(editorCommandKeymap(shortcutOverrides.value))
            })
        )
      })

      // CodeMirror has no `automaticLayout`; panels resize without a window event.
      if (parent) {
        observer = new ResizeObserver(() => target.requestMeasure())
        observer.observe(parent)
      }
    },

    async setLanguage(id: LanguageId): Promise<void> {
      languageId = id
      await applyLanguage(id)
    },

    destroy(): void {
      if (destroyed) return
      destroyed = true
      observer?.disconnect()
      observer = null
      scope.stop()
      if (view) unregisterEditorView(view)
      view = null
    }
  }
}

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

  const languageId: LanguageId =
    options.languageId ?? entry?.languageId ?? (path ? languageIdFromPath(path) : 'plaintext')

  const initialDoc = entry ? entry.doc : (options.doc ?? '')
  // `Text` and `string` both report length in characters.
  const clamp = (offset: number): number => Math.min(Math.max(offset, 0), initialDoc.length)

  // settings.json gets its own JSON5 schema service — loaded lazily into a
  // compartment so yaml/json-schema-library/codemirror-json-schema (~550 KB)
  // never rides along on every other editor surface.
  const settingsPath = getSettingsFilePath()
  const isSettings = !!path && !!settingsPath && path === settingsPath
  const settingsJsonCompartment = new Compartment()

  const foundation = editorFoundation({
    languageId,
    readOnly: options.readOnly,
    label: path ? `Editor: ${path.split(/[\\/]/).pop()}` : undefined,
    extensions: [
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        if (path) syncDoc(path, update.state.doc)
        options.onChange?.(update.state.doc, update.view)
      }),
      // Language servers attach to *files*, which is exactly what having a
      // `path` means here — so a code tab and the wiki editor both get LSP
      // without asking for it, and a scratch buffer or a diff pane (which
      // builds its views from `editorFoundation` directly) never does.
      // Completion and hover are not here: they live in the settings clusters,
      // where their settings can reconfigure them without rebuilding the view.
      path
        ? lspExtensions({
            path: entry?.path ?? path,
            languageId: lspLanguageIdFromPath(entry?.path ?? path)
          })
        : [],
      settingsJsonCompartment.of([]),
      options.extensions ?? []
    ]
  })

  const state = EditorState.create({
    doc: initialDoc,
    selection: options.selection
      ? { anchor: clamp(options.selection.anchor), head: clamp(options.selection.head) }
      : undefined,
    extensions: foundation.extensions
  })

  const view = new EditorView({ state, parent: options.parent })
  foundation.attach(view, options.parent)

  let destroyed = false

  if (isSettings && path) {
    void import('./settingsJson')
      .then(({ settingsJsonExtensions }) => {
        if (destroyed) return
        view.dispatch({
          effects: settingsJsonCompartment.reconfigure(settingsJsonExtensions(path))
        })
      })
      .catch((err) => {
        console.warn('[codemirror] failed to load settings.json schema extensions:', err)
      })
  }

  return {
    view,
    path: entry?.path ?? null,
    get languageId() {
      return foundation.languageId
    },
    setLanguage(id: LanguageId): Promise<void> {
      return foundation.setLanguage(id)
    },
    setDoc(content: string): void {
      // Snapshot + replay the scroll position in the same transaction: a bare
      // whole-document replace resets the viewport to the document start, and a
      // post-dispatch scrollTop restore clamps against CM's momentarily-shrunken
      // scrollHeight. The effect is applied inside the measure cycle instead.
      const scroll = view.scrollSnapshot()
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
        effects: scroll
      })
    },
    getValue(): string {
      return view.state.doc.toString()
    },
    destroy(): void {
      if (destroyed) return
      destroyed = true
      foundation.destroy()
      view.destroy()
      if (path) releaseDoc(path)
    }
  }
}
