/**
 * Go to definition, find all references, go to symbol.
 *
 * `clickToDefinition.ts` drives the first of those from the mouse; everything
 * it needs — resolving at an offset rather than the caret, and asking without
 * announcing the answer — is exported from here.
 *
 * These are the three commands the registry declared as `unavailable` when
 * WS15-4 landed; this module fills in their `run`. All three are asynchronous
 * and CodeMirror commands are not, so each returns `true` the moment it decides
 * it can handle the keystroke and finishes the work in the background.
 *
 * **Why cross-file navigation is installed rather than imported.** Opening a
 * file means `useEditorPanel`, which reaches `stores/code`, which imports
 * `commandRegistry`, which imports this module — a cycle. The previous engine
 * had the same problem and solved it by patching one of its services at startup;
 * the same shape works here without the private API: `useEditorCommands`
 * installs a host once at app init, and this module never learns what an editor
 * panel is.
 */

import { EditorView } from '@codemirror/view'
import type { LspLocation, LspPosition, LspTextDocument } from '@shared/lsp'
import { normalizePath } from '@renderer/utils/samePath'
import { editorOverlay, type QuickPickItem, type QuickPickRequest } from '../search'
import { capabilitiesFor, currentVersion, lspRequest, textDocument } from './bridge'
import { lspDocument, lspEnabledForLanguage, type LspDocumentInfo } from './client'
import {
  flattenSymbols,
  offsetToPosition,
  positionToOffset,
  rangeToOffsets,
  symbolKindIcon,
  uriToPath,
  type FlatSymbol
} from './protocol'

// ---------------------------------------------------------------------------
// The host
// ---------------------------------------------------------------------------

export interface NavigationHost {
  /** Open (or focus) `path` and reveal a 1-based line/column. */
  openLocation: (path: string, line: number, column: number) => void | Promise<void>
}

let host: NavigationHost | null = null

/** Install the cross-file opener. Called once, from `useEditorCommands`. */
export function setNavigationHost(next: NavigationHost): void {
  host = next
}

/**
 * Open the file a URI names, at its top.
 *
 * The hover tooltip's "Defined in …" footer uses this. It deliberately does not
 * take a position: the server gave a file, not a range, and guessing a line
 * would land the caret somewhere arbitrary. Go-to-definition remains the
 * precise route; this is the "just show me that file" one.
 */
export async function openUri(uri: string): Promise<void> {
  if (!host) {
    console.warn('[lsp] no navigation host installed; cannot open', uri)
    return
  }
  await host.openLocation(uriToPath(uri), 1, 1)
}

// ---------------------------------------------------------------------------
// Shared plumbing
// ---------------------------------------------------------------------------

/** The document context a navigation command needs, or null when it cannot run. */
function context(view: EditorView): LspDocumentInfo | null {
  const info = view.state.facet(lspDocument)
  if (!info || !lspEnabledForLanguage(info.languageId)) return null
  return info
}

/**
 * Where to ask about. Defaults to the caret because that is what a keyboard
 * command means by "here"; the mouse passes an offset instead, since a
 * modifier-click must resolve what is *under the pointer* without first
 * dragging the selection there.
 */
function requestParams(
  view: EditorView,
  info: LspDocumentInfo,
  pos = view.state.selection.main.head
): { document: LspTextDocument; position: LspPosition } {
  return {
    document: textDocument(
      info.path,
      info.languageId,
      view.state.doc.toString(),
      currentVersion(info.path)
    ),
    position: offsetToPosition(view.state.doc, pos)
  }
}

function say(view: EditorView, message: string): void {
  const handlers = view.state.facet(editorOverlay)
  if (handlers) handlers.notify(message)
  else console.info('[lsp]', message)
}

function pick(view: EditorView, request: QuickPickRequest): boolean {
  const handlers = view.state.facet(editorOverlay)
  if (!handlers) {
    // A surface with no chrome (a diff pane) cannot show a list. Say so rather
    // than silently dropping results the server did the work to produce.
    say(view, `${request.title} is only available in an editor tab`)
    return false
  }
  handlers.openQuickPick(request)
  return true
}

/** Move the caret to `range` in this view, or open the file that owns it. */
async function reveal(
  view: EditorView,
  info: LspDocumentInfo,
  location: LspLocation
): Promise<void> {
  const path = uriToPath(location.uri)

  if (normalizePath(path) === normalizePath(info.path)) {
    const { from, to } = rangeToOffsets(view.state.doc, location.range)
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: EditorView.scrollIntoView(from, { y: 'center' })
    })
    view.focus()
    return
  }

  if (!host) {
    console.warn('[lsp] no navigation host installed; cannot open', path)
    return
  }
  await host.openLocation(path, location.range.start.line + 1, location.range.start.character + 1)
}

/**
 * One line of source per location, for the quick pick's second row.
 *
 * The current file comes from the view, so it reflects unsaved edits; other
 * files are read from disk, deduplicated by path and capped — "find all
 * references" on a widely-used symbol can name a hundred files, and a hundred
 * reads to decorate a list nobody will scroll to the bottom of is not a trade
 * worth making. Uncapped files simply show no preview.
 */
const PREVIEW_FILE_LIMIT = 30

async function previewIndex(
  view: EditorView,
  info: LspDocumentInfo,
  locations: LspLocation[]
): Promise<Map<string, string[]>> {
  const index = new Map<string, string[]>()
  const own = normalizePath(info.path)
  index.set(own, view.state.doc.toString().split(/\r\n|\r|\n/))

  const paths = [...new Set(locations.map((location) => normalizePath(uriToPath(location.uri))))]
    .filter((path) => path !== own)
    .slice(0, PREVIEW_FILE_LIMIT)

  await Promise.all(
    paths.map(async (path) => {
      try {
        const content = await window.api.fsReadFile(path)
        index.set(path, content.split(/\r\n|\r|\n/))
      } catch {
        // Unreadable (deleted, outside the sandbox) — the row just loses its
        // preview line, which is not worth failing the whole command over.
      }
    })
  )

  return index
}

function fileLabel(path: string): string {
  return path.replace(/\\/g, '/').split('/').pop() ?? path
}

// ---------------------------------------------------------------------------
// Go to definition
// ---------------------------------------------------------------------------

export function goToDefinition(view: EditorView): boolean {
  return definitionCommand(view)
}

/**
 * The same command, resolved at a document offset — what `clickToDefinition`
 * runs on a modifier-click. Returns false when there is no server behind this
 * view, which is how the click falls through to CodeMirror's own handling
 * (Ctrl-click adds a cursor) instead of appearing to do nothing.
 */
export function goToDefinitionAt(view: EditorView, pos: number): boolean {
  return definitionCommand(view, pos)
}

/**
 * The locations at `pos`, or null when there is nothing to ask or nothing came
 * back.
 *
 * Silent by design: this is the probe behind the modifier-hover underline, and
 * a pointer crossing a comment must not raise the messages an invoked command
 * rightly does.
 */
export async function definitionsAt(view: EditorView, pos: number): Promise<LspLocation[] | null> {
  const info = context(view)
  if (!info) return null

  const capabilities = capabilitiesFor(info.languageId)
  if (capabilities && !capabilities.definition) return null

  const result = await lspRequest('definition', requestParams(view, info, pos))
  if (!result.ok || result.result.length === 0) return null
  return result.result
}

function definitionCommand(view: EditorView, pos?: number): boolean {
  const info = context(view)
  if (!info) return false

  const capabilities = capabilitiesFor(info.languageId)
  if (capabilities && !capabilities.definition) {
    say(view, 'The language server does not provide definitions')
    return true
  }

  void (async () => {
    const result = await lspRequest('definition', requestParams(view, info, pos))
    if (!result.ok) {
      say(view, `Go to definition failed: ${result.error}`)
      return
    }
    if (result.result.length === 0) {
      say(view, 'No definition found')
      return
    }
    // A single answer is the overwhelmingly common case and jumping straight
    // there is the whole point of the command; several (a trait and its impls,
    // an overload set) is a choice the user has to make.
    if (result.result.length === 1) {
      await reveal(view, info, result.result[0])
      return
    }
    await showLocations(view, info, result.result, {
      title: 'Definitions',
      placeholder: 'Filter definitions…',
      emptyMessage: 'No definition found'
    })
  })()

  return true
}

// ---------------------------------------------------------------------------
// Find all references
// ---------------------------------------------------------------------------

export function goToReferences(view: EditorView): boolean {
  const info = context(view)
  if (!info) return false

  const capabilities = capabilitiesFor(info.languageId)
  if (capabilities && !capabilities.references) {
    say(view, 'The language server does not provide references')
    return true
  }

  void (async () => {
    const result = await lspRequest('references', requestParams(view, info))
    if (!result.ok) {
      say(view, `Find references failed: ${result.error}`)
      return
    }
    if (result.result.length === 0) {
      say(view, 'No references found')
      return
    }
    await showLocations(view, info, result.result, {
      title: `References (${result.result.length})`,
      placeholder: 'Filter references…',
      emptyMessage: 'No references found'
    })
  })()

  return true
}

async function showLocations(
  view: EditorView,
  info: LspDocumentInfo,
  locations: LspLocation[],
  labels: { title: string; placeholder: string; emptyMessage: string }
): Promise<void> {
  const previews = await previewIndex(view, info, locations)
  const byId = new Map<string, LspLocation>()

  const items: QuickPickItem[] = locations.map((location, index) => {
    const path = normalizePath(uriToPath(location.uri))
    const line = location.range.start.line
    const id = `${index}`
    byId.set(id, location)

    return {
      id,
      label: `${fileLabel(path)}:${line + 1}`,
      description: path === normalizePath(info.path) ? 'this file' : path,
      detail: previews.get(path)?.[line]?.trim(),
      icon: 'i-lucide-file-code'
    }
  })

  pick(view, {
    ...labels,
    items,
    onPick: (item) => {
      const location = byId.get(item.id)
      if (location) void reveal(view, info, location)
    }
  })
}

// ---------------------------------------------------------------------------
// Go to symbol in file
// ---------------------------------------------------------------------------

export function goToSymbol(view: EditorView): boolean {
  const info = context(view)
  if (!info) return false

  const capabilities = capabilitiesFor(info.languageId)
  if (capabilities && !capabilities.documentSymbols) {
    say(view, 'The language server does not provide document symbols')
    return true
  }

  void (async () => {
    const result = await lspRequest('documentSymbols', {
      document: requestParams(view, info).document
    })
    if (!result.ok) {
      say(view, `Go to symbol failed: ${result.error}`)
      return
    }

    const symbols = flattenSymbols(result.result)
    if (symbols.length === 0) {
      say(view, 'No symbols in this file')
      return
    }

    const byId = new Map<string, FlatSymbol>()
    const items: QuickPickItem[] = symbols.map((symbol, index) => {
      const id = `${index}`
      byId.set(id, symbol)
      return {
        id,
        label: symbol.name,
        description: symbol.detail || symbol.container || undefined,
        icon: symbolKindIcon(symbol.kind),
        depth: symbol.depth
      }
    })

    pick(view, {
      title: 'Go to Symbol',
      placeholder: 'Filter symbols…',
      emptyMessage: 'No symbols in this file',
      items,
      onPick: (item) => {
        const symbol = byId.get(item.id)
        if (!symbol) return
        // The *selection* range is the name; the plain range spans the whole
        // declaration, so landing on it would put the caret on `pub fn` rather
        // than on the thing you searched for.
        const pos = positionToOffset(view.state.doc, symbol.selectionRange.start)
        view.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'center' })
        })
        view.focus()
      }
    })
  })()

  return true
}
