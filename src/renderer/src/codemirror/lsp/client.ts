/**
 * The CodeMirror side of the language-server bridge.
 *
 * Three pieces, installed from two different places:
 *
 *   - `lspExtensions(info)` — document sync and diagnostics, installed by
 *     `createEditor` for any editor that has a path. A code tab and the wiki
 *     editor therefore get language support without either of them knowing
 *     that LSP exists.
 *   - `lspCompletionSource` and `lspInteractionExtensions` — added by
 *     `settingsExtensions`, because that is where the settings they answer to
 *     already live and where the compartment that reconfigures them sits. Both
 *     no-op in a view with no `lspDocument` facet (diff panes, previews), so
 *     they are safe to install everywhere.
 *
 * Why sync is debounced but requests are not: `didChange` is chatter — the
 * server only needs to know eventually, and one message per keystroke would
 * have tsserver reparsing on every character. A *request* is the user waiting,
 * and it carries the whole document with it, so the main process syncs before
 * dispatching and a completion fired mid-debounce is still answered against
 * what is on screen.
 */

import type { CompletionResult, CompletionSource } from '@codemirror/autocomplete'
import { setDiagnostics } from '@codemirror/lint'
import { Facet, type Extension } from '@codemirror/state'
import {
  EditorView,
  hoverTooltip,
  ViewPlugin,
  type PluginValue,
  type ViewUpdate
} from '@codemirror/view'
import { effectScope, watch } from 'vue'
import type { LspDiagnostic, LspTextDocument } from '@shared/lsp'
import { useSettingsStore } from '@renderer/stores/settings'
import { renderMarkdownPlain } from '@renderer/utils/markdown'
import type { LanguageId } from '../languages'
import {
  capabilitiesFor,
  currentVersion,
  lspNotify,
  lspRequest,
  nextVersion,
  registerDiagnosticsSink,
  startLspBridge,
  textDocument
} from './bridge'
import {
  flattenMarkup,
  offsetToPosition,
  pathToUri,
  rangeToOffsets,
  toCmDiagnostics,
  toCompletion
} from './protocol'

// ---------------------------------------------------------------------------
// Which languages have a server
// ---------------------------------------------------------------------------

/**
 * Language id → the setting that switches its server off.
 *
 * This table doubles as the answer to "should we even try?": a language absent
 * from it has no server config in the main process either, so opening a
 * document for it would be an IPC round trip whose only outcome is an
 * `unavailable` status. WS15-8 adds a server config and a key here together.
 */
const LSP_LANGUAGE_SETTINGS = {
  typescript: 'editor.lsp.typescript',
  tsx: 'editor.lsp.typescript',
  javascript: 'editor.lsp.typescript',
  jsx: 'editor.lsp.typescript',
  vue: 'editor.lsp.vue',
  rust: 'editor.lsp.rust'
} as const

type LspCapableLanguage = keyof typeof LSP_LANGUAGE_SETTINGS

/** The per-language toggle for `languageId`, or null when no server serves it. */
export function lspSettingForLanguage(
  languageId: string
): (typeof LSP_LANGUAGE_SETTINGS)[LspCapableLanguage] | null {
  return LSP_LANGUAGE_SETTINGS[languageId as LspCapableLanguage] ?? null
}

/** True when language servers are on *and* this language is enabled. */
export function lspEnabledForLanguage(languageId: string): boolean {
  const settings = useSettingsStore()
  if (!settings.get('editor.lsp.enabled')) return false
  const key = lspSettingForLanguage(languageId)
  return key !== null && settings.get(key)
}

// ---------------------------------------------------------------------------
// The document a view is editing
// ---------------------------------------------------------------------------

export interface LspDocumentInfo {
  /** Absolute path — the document's identity everywhere in the bridge. */
  path: string
  languageId: LanguageId
}

/**
 * Present only on views editing a real file. Its absence is what makes the
 * completion source and hover safe to install unconditionally: a diff pane or a
 * scratch buffer simply has no document to ask about.
 */
export const lspDocument = Facet.define<LspDocumentInfo, LspDocumentInfo | null>({
  combine: (values) => values[0] ?? null
})

/** The view's document, framed for the wire at its current version. */
function snapshot(view: EditorView, info: LspDocumentInfo): LspTextDocument {
  return textDocument(
    info.path,
    info.languageId,
    view.state.doc.toString(),
    currentVersion(info.path)
  )
}

// ---------------------------------------------------------------------------
// Document sync
// ---------------------------------------------------------------------------

class LspDocumentSync implements PluginValue {
  private readonly info: LspDocumentInfo | null
  private readonly scope = effectScope(true)
  private unregisterSink: (() => void) | null = null
  private syncTimer: ReturnType<typeof setTimeout> | null = null
  private opened = false
  private destroyed = false
  /** Last payload from the server, kept so the diagnostics toggle can restore it. */
  private received: LspDiagnostic[] = []
  /** Diagnostics awaiting a dispatch, and whether a flush is already queued. */
  private pending: LspDiagnostic[] | null = null
  private flushQueued = false

  constructor(private readonly view: EditorView) {
    this.info = view.state.facet(lspDocument)
    if (!this.info) return

    startLspBridge()
    const info = this.info
    this.unregisterSink = registerDiagnosticsSink(info.path, (diagnostics) => {
      this.received = diagnostics
      this.queueDiagnostics()
    })

    // Watched rather than read once: turning `editor.lsp.enabled` on should
    // light up the files that are already open, not only the next one.
    this.scope.run(() => {
      const settings = useSettingsStore()
      watch(
        () => lspEnabledForLanguage(info.languageId),
        (enabled) => (enabled ? this.open() : this.close()),
        { immediate: true }
      )
      // Turning diagnostics off has to clear the marks already drawn.
      watch(
        () => settings.get('editor.lsp.diagnostics'),
        () => this.queueDiagnostics()
      )
    })
  }

  update(update: ViewUpdate): void {
    if (!update.docChanged || !this.info || !this.opened) return
    // One version bump per change, so a request built between two debounce
    // ticks carries a version that matches the text it sends with it.
    nextVersion(this.info.path)
    this.scheduleSync()
  }

  destroy(): void {
    this.destroyed = true
    if (this.syncTimer !== null) clearTimeout(this.syncTimer)
    this.syncTimer = null
    this.scope.stop()
    this.unregisterSink?.()
    this.unregisterSink = null
    this.close()
  }

  /** Tell the server the file was written — check-on-save servers need it. */
  notifySaved(): void {
    if (!this.info || !this.opened) return
    lspNotify({ kind: 'didSave', document: snapshot(this.view, this.info) })
  }

  private open(): void {
    if (this.opened || !this.info || this.destroyed) return
    this.opened = true
    nextVersion(this.info.path)
    lspNotify({ kind: 'didOpen', document: snapshot(this.view, this.info) })
  }

  private close(): void {
    if (!this.opened || !this.info) return
    this.opened = false
    lspNotify({
      kind: 'didClose',
      uri: pathToUri(this.info.path),
      filePath: this.info.path,
      languageId: this.info.languageId
    })
    this.received = []
    this.queueDiagnostics()
  }

  private scheduleSync(): void {
    if (this.syncTimer !== null) clearTimeout(this.syncTimer)
    this.syncTimer = setTimeout(() => {
      this.syncTimer = null
      if (this.destroyed || !this.info || !this.opened) return
      lspNotify({ kind: 'didChange', document: snapshot(this.view, this.info) })
    }, useSettingsStore().get('editor.lsp.syncDelay'))
  }

  /**
   * Diagnostics reach this from three places — an IPC push, the sink's
   * immediate replay inside this plugin's *constructor*, and a settings watcher
   * — and none of them may dispatch synchronously, because CodeMirror forbids a
   * dispatch during an update and a plugin is constructed inside one. Queueing
   * to a microtask sidesteps that and coalesces a burst of publishes into a
   * single transaction.
   */
  private queueDiagnostics(): void {
    this.pending = useSettingsStore().get('editor.lsp.diagnostics') ? this.received : []
    if (this.flushQueued) return

    this.flushQueued = true
    queueMicrotask(() => {
      this.flushQueued = false
      const next = this.pending
      this.pending = null
      if (this.destroyed || next === null) return
      this.view.dispatch(
        setDiagnostics(this.view.state, toCmDiagnostics(this.view.state.doc, next))
      )
    })
  }
}

const documentSync = ViewPlugin.fromClass(LspDocumentSync)

/**
 * Language-server support for one file-backed editor. Completion and hover are
 * deliberately not here — see the module header.
 */
export function lspExtensions(info: LspDocumentInfo): Extension {
  return [lspDocument.of(info), documentSync]
}

/** Tell the server the view's file was just written to disk. */
export function notifyDocumentSaved(view: EditorView): void {
  view.plugin(documentSync)?.notifySaved()
}

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

/** The identifier being typed, which is also the range a completion replaces. */
const WORD_BEFORE = /[\w$]+/
/** What CodeMirror may filter locally against without re-querying the server. */
const WORD = /[\w$]*/

/**
 * Completions from the language server.
 *
 * Trigger characters are what this source exists to handle. CodeMirror has no
 * notion of them — a source decides for itself whether a position is
 * interesting — so `editor.suggestOnTriggerCharacters` is honoured *here*,
 * against the character list the server advertised at initialize. CodeMirror
 * re-queries on any typed input, so a bare `.` does reach us; without this
 * branch it would produce nothing until a letter followed it.
 */
export const lspCompletionSource: CompletionSource = async (context) => {
  const info = context.state.facet(lspDocument)
  if (!info) return null

  const settings = useSettingsStore()
  if (!settings.get('editor.lsp.completions')) return null
  if (!lspEnabledForLanguage(info.languageId)) return null

  const capabilities = capabilitiesFor(info.languageId)
  if (capabilities && !capabilities.completion) return null

  const word = context.matchBefore(WORD_BEFORE)
  const previous = context.pos > 0 ? context.state.sliceDoc(context.pos - 1, context.pos) : ''
  const isTrigger = !word && (capabilities?.completionTriggerCharacters ?? []).includes(previous)

  if (!context.explicit && !word && !isTrigger) return null
  if (isTrigger && !settings.get('editor.suggestOnTriggerCharacters')) return null

  const result = await lspRequest('completion', {
    document: snapshotOf(context.state.doc.toString(), info),
    position: offsetToPosition(context.state.doc, context.pos),
    context: isTrigger ? { triggerKind: 2, triggerCharacter: previous } : { triggerKind: 1 }
  })

  if (context.aborted || !result.ok || result.result.items.length === 0) return null

  return {
    from: word?.from ?? context.pos,
    options: result.result.items.map((item, index) =>
      toCompletion(item, index, { renderInfo: renderDocumentation })
    ),
    // An incomplete list must be re-fetched as the user narrows it; a complete
    // one is CodeMirror's to filter locally, which is instant.
    validFor: result.result.isIncomplete ? undefined : WORD
  } satisfies CompletionResult
}

function snapshotOf(text: string, info: LspDocumentInfo): LspTextDocument {
  return textDocument(info.path, info.languageId, text, currentVersion(info.path))
}

/** Documentation body — markdown through the app's own renderer. */
function renderDocumentation(markdown: string): Node {
  const dom = document.createElement('div')
  dom.className = 'cm-lspDocumentation'
  dom.innerHTML = renderMarkdownPlain(markdown)
  return dom
}

// ---------------------------------------------------------------------------
// Hover
// ---------------------------------------------------------------------------

/**
 * Hover documentation, opening after `hoverTime` ms.
 *
 * Both `editor.hover.enabled` — the general "do tooltips at all" switch, which
 * predates LSP — and `editor.lsp.hover` have to be on. The first is about the
 * interaction, the second about who answers it.
 */
export function lspHoverExtension(hoverTime: number): Extension {
  return hoverTooltip(
    async (view, pos) => {
      const info = view.state.facet(lspDocument)
      if (!info) return null
      if (!useSettingsStore().get('editor.lsp.hover')) return null
      if (!lspEnabledForLanguage(info.languageId)) return null

      const capabilities = capabilitiesFor(info.languageId)
      if (capabilities && !capabilities.hover) return null

      const result = await lspRequest('hover', {
        document: snapshotOf(view.state.doc.toString(), info),
        position: offsetToPosition(view.state.doc, pos)
      })
      if (!result.ok || !result.result) return null

      const markdown = flattenMarkup(result.result.contents).trim()
      if (!markdown) return null

      const range = result.result.range
        ? rangeToOffsets(view.state.doc, result.result.range)
        : { from: pos, to: pos }

      return {
        pos: range.from,
        end: range.to,
        above: true,
        create: () => {
          const dom = document.createElement('div')
          dom.className = 'cm-tooltip-lspHover'
          dom.innerHTML = renderMarkdownPlain(markdown)
          return { dom }
        }
      }
    },
    { hoverTime, hideOnChange: true }
  )
}

/**
 * Layout for the two DOM surfaces this module builds by hand.
 *
 * Colours are deliberately absent: both sit inside `.cm-tooltip`, which
 * `theme/chrome.ts` already paints, and the code blocks carry Shiki's own
 * inline colours. What is left is containment — an unbounded hover over a
 * generic-heavy signature will happily grow wider than the window.
 */
const lspSurfaceTheme = EditorView.theme({
  '.cm-tooltip-lspHover, .cm-lspDocumentation': {
    padding: '6px 10px',
    maxWidth: '42rem',
    maxHeight: '20rem',
    overflow: 'auto',
    lineHeight: '1.5'
  },
  '.cm-tooltip-lspHover p, .cm-lspDocumentation p': { margin: '0 0 0.5em' },
  '.cm-tooltip-lspHover p:last-child, .cm-lspDocumentation p:last-child': { margin: '0' },
  '.cm-tooltip-lspHover pre, .cm-lspDocumentation pre': {
    margin: '0 0 0.5em',
    padding: '6px 8px',
    borderRadius: 'var(--ui-radius, 0.25rem)',
    overflowX: 'auto'
  },
  '.cm-tooltip-lspHover pre:last-child, .cm-lspDocumentation pre:last-child': { margin: '0' },
  '.cm-tooltip-lspHover code, .cm-lspDocumentation code': { fontSize: '95%' },
  // The completion info panel is positioned beside the popup and has no width
  // of its own; without a floor it collapses to its longest word.
  '.cm-completionInfo': { minWidth: '16rem' }
})

/**
 * The hover/presentation half of the LSP client, for `settingsExtensions` to
 * install. Returns nothing when language servers are off, so the feature
 * reconfigures cleanly out of a running editor instead of lingering.
 */
export function lspInteractionExtensions(options: {
  enabled: boolean
  hover: boolean
  hoverDelay: number
}): Extension {
  if (!options.enabled) return []
  return [lspSurfaceTheme, options.hover ? lspHoverExtension(options.hoverDelay) : []]
}
