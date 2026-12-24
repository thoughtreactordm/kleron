/**
 * Settings reconfigure through `Compartment`s, never recreating the view. Path-backed docs come
 * from `docRegistry`. A `ResizeObserver` drives `requestMeasure` since Dockview resizes without a
 * window event. `editorFoundation` exists for `MergeView`, which builds its own views.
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
 * Pin the editor to its parent and scroll inside it. CodeMirror's base theme leaves `.cm-editor`
 * at `height: auto` and sets only `overflow-x`, so a long file would otherwise overflow its panel.
 * Layout, not palette, so it is never rebuilt on a theme change.
 */
const layoutTheme = EditorView.theme({
  '&': { height: '100%', maxHeight: '100%' },
  '.cm-scroller': { overflowY: 'auto' }
})

/**
 * Centre `y: 'center'` scrolls inside the editor's own scroller only. Otherwise CodeMirror also
 * centres in overflowing ancestors like `overflow: hidden` panel wrappers, which scroll and slide
 * the tab strip out of view. Horizontally it acts like `nearest`, clear of the gutter.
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
  languageId: LanguageId
  readOnly?: boolean
  /**
   * Pin the view to its parent's height and scroll inside it (default). Merge panes set this to
   * false, because `MergeView` sizes both editors to their content and scrolls the `.cm-mergeView`
   * wrapper, keeping the two sides vertically aligned.
   */
  fill?: boolean
  /** Accessible name of the editable content; defaults to "Code editor". */
  label?: string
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
  setLanguage(id: LanguageId): Promise<void>
  /** Tear down watchers, the observer and the theme registration. */
  destroy(): void
}

/**
 * The settings, theme and language machinery of an editor without the view. A caller builds its
 * own `EditorView` (or `MergeView` does) from `extensions`, then calls `attach`.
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
    options.fill === false ? [] : [layoutTheme, centerWithinScroller],
    history(),
    highlightSpecialChars(),
    dropCursor(),
    rectangularSelection(),
    crosshairCursor(),
    // Alt, not Ctrl/Cmd, is the multi-cursor modifier, because Ctrl/Cmd click navigates
    // (`lsp/clickToDefinition`). Alt-drag adds its rectangle to the existing selection rather than
    // replacing it. `MouseSelection` reads this facet at mousedown, so a click and its drag agree.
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
    // `.cm-content` is a textbox, so without a name a screen reader announces only "edit text".
    // The explicit tabindex keeps a read-only editor keyboard-scrollable and satisfies axe's
    // scrollable-region-focusable rule.
    EditorView.contentAttributes.of({
      'aria-label': options.label ?? 'Code editor',
      tabindex: '0'
    }),

    displayCompartment.of(displayExtensions(initial)),
    behaviorCompartment.of(behaviorExtensions(initial)),
    wrapCompartment.of(wrapExtensions(initial)),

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
  readOnly?: boolean
  /**
   * Caret to open on, as document offsets, seeded into the initial state so the view never renders
   * at 0:0 first. Offsets are clamped, since a remembered position may outlive an edit that
   * shortened the file. The caller scrolls it into view, as nothing is measured yet.
   */
  selection?: { anchor: number; head: number }
  extensions?: Extension
  onChange?: (doc: Text, view: EditorView) => void
}

export interface EditorHandle {
  readonly view: EditorView
  /** Normalised registry path, or null for a scratch buffer. */
  readonly path: string | null
  /** Language currently loaded into the language compartment. */
  readonly languageId: LanguageId
  setLanguage(id: LanguageId): Promise<void>
  setDoc(content: string): void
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
      // Language servers attach wherever there is a `path`, so code tabs and the wiki editor get
      // LSP, while scratch buffers and diff panes never do. Completion and hover sit in the
      // settings clusters so they reconfigure without rebuilding the view.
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
      // Snapshot and replay the scroll position in the same transaction. A bare whole-document
      // replace resets the viewport to the document start, and restoring scrollTop after dispatch
      // clamps against CodeMirror's momentarily shrunken scrollHeight. The effect runs in the
      // measure cycle.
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
