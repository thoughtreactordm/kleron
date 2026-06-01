// =============================================================================
// Phase X — Builder Mode — Inspector IPC handlers (WS-C)
// =============================================================================
// Registers the envelope-based `builder:*` channels that make the element
// picker and selection resolution work end-to-end:
//
//   builder:picker:enter           — request → void
//   builder:picker:exit            — request → void
//   builder:inspect:node           — request → SelectedElement
//   builder:inspect:resolveEditable — request → ResolveEditableResponse
//
// And these push events (main → renderer):
//
//   builder:picker:hover           — { backendNodeId, boundingBox }
//   builder:picker:pick            — { backendNodeId }
//
// Every request is wrapped in a BuilderIpcEnvelope and unwrapped into a
// BuilderIpcResult<T> with a correlationId echo. Errors never throw across
// the IPC boundary — they are classified into a `BuilderError` code by the
// `toBuilderError` helper from the CDP wrappers and returned as `ok: false`.
//
// The raw CDP wrappers (screenshot, evaluate, highlight, raw) are owned by
// a follow-up card and land in a sibling file when the consumers for them
// start mattering. Keeping them out of here means this file is exactly the
// "what the picker needs to work" slice of the WS-C IPC surface.
//
// Reference: WS-C — CDP Bridge & Selection Store §builder:* IPC channel taxonomy.
// =============================================================================

import { readFile } from 'node:fs/promises'
import { BrowserWindow, ipcMain } from 'electron'
import {
  BUILDER_CHANNELS,
  type BuilderIpcEnvelope,
  type BuilderIpcResult,
  type EmptyPayload,
  type EvaluateRequest,
  type EvaluateResponse,
  type HighlightRequest,
  type InspectNodeRequest,
  type InspectNodeResponse,
  type PickerHoverEvent,
  type PickerPickEvent,
  type RawRequest,
  type RawResponse,
  type ResolveEditableRequest,
  type ResolveEditableResponse,
  type ScreenshotRequest,
  type ScreenshotResponse
} from '@shared/builder/types'
import { getPreviewSessionManager } from '../builder/PreviewSessionManager'
import {
  evaluate as cdpEvaluate,
  highlight as cdpHighlight,
  inspect as cdpInspect,
  raw as cdpRaw,
  screenshot as cdpScreenshot,
  toBuilderError,
  type CdpSession
} from '../builder/cdp-wrappers'
import { resolveEditableAncestor } from '../builder/resolve-editable-ancestor'
import { PickerController, type PickerEventSink } from '../builder/picker'

// -----------------------------------------------------------------------------
// Envelope helpers
// -----------------------------------------------------------------------------

/**
 * Run a typed envelope handler and pack the result (or a classified error)
 * into a `BuilderIpcResult<T>`. The outer IPC boundary MUST always resolve
 * with a result object — never reject — so the preload bridge can unwrap
 * `ok: false` into a thrown tagged Error and the store sees a discriminated
 * value either way.
 */
async function runEnvelope<TReq, TRes>(
  channel: string,
  envelope: BuilderIpcEnvelope<TReq>,
  handler: (sessionId: string, payload: TReq) => Promise<TRes>
): Promise<BuilderIpcResult<TRes>> {
  try {
    const value = await handler(envelope.sessionId, envelope.payload)
    return { correlationId: envelope.correlationId, ok: true, value }
  } catch (e) {
    // Log the full error (stack + nested detail) in the main-process console
    // so failures don't vanish into the IPC ok:false envelope. The renderer
    // store only receives the short `.message` via BuilderError.

    console.error(
      `[builderInspectorIpc] ${channel} failed (session=${envelope.sessionId}, correlationId=${envelope.correlationId}):`,
      e
    )
    const tagged = toBuilderError(e, 'internal')
    return {
      correlationId: envelope.correlationId,
      ok: false,
      error: tagged.builderError
    }
  }
}

/**
 * Build a `CdpSession` by fusing the shared `PreviewSession` data bag with a
 * closure over `manager.sendCommand(sessionId, …)`. Lets the cdp-wrappers +
 * resolver call into the debugger without holding a reference to the manager
 * or the underlying WebContentsView — same rationale as the CDP wrappers'
 * "PreviewSession shape gap" note.
 *
 * Throws if the session isn't known to the manager — callers surface that
 * as a `no_session` BuilderError via toBuilderError's string heuristics.
 */
function buildCdpSession(sessionId: string): CdpSession {
  const manager = getPreviewSessionManager()
  const session = manager.get(sessionId)
  if (!session) {
    throw new Error(`no_session: PreviewSessionManager has no session id="${sessionId}"`)
  }
  return {
    ...session,
    sendCommand: <T = unknown>(method: string, params?: object) =>
      manager.sendCommand<T>(sessionId, method, params)
  }
}

// -----------------------------------------------------------------------------
// Registration
// -----------------------------------------------------------------------------

let registered = false

export function registerBuilderInspectorHandlers(getMainWindow: () => BrowserWindow | null): void {
  if (registered) return
  registered = true

  const manager = getPreviewSessionManager()

  // Push-event sink: the picker controller calls these when Overlay events
  // fire; we forward them to the renderer as `builder:picker:hover` /
  // `builder:picker:pick`. Guarded against a closed main window.
  const sink: PickerEventSink = {
    onHover(payload) {
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      // The picker controller only carries a backendNodeId today; the
      // charter's PickerHoverEvent also has a boundingBox. We fill a zero
      // rect here — the disclosure UI doesn't render it and a hot-path
      // DOM.getBoxModel per hover would double the CDP round-trip cost for
      // no user-visible win. When the insights strip needs it, upgrade to
      // a batched box-model fetch.
      const event: PickerHoverEvent = {
        backendNodeId: payload.backendNodeId,
        boundingBox: { x: 0, y: 0, width: 0, height: 0 }
      }
      window.webContents.send(BUILDER_CHANNELS.PICKER_HOVER, event)
    },
    onPick(payload) {
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      const event: PickerPickEvent = { backendNodeId: payload.backendNodeId }
      window.webContents.send(BUILDER_CHANNELS.PICKER_PICK, event)
    }
  }

  const picker = new PickerController(manager, sink)

  // Clean up picker state on session crash so a re-entered session doesn't
  // try to unsubscribe from a dead debugger.
  manager.on('session:crashed', (data: { session: { id: string } }) => {
    picker.forget(data.session.id)
  })

  // ---- builder:picker:enter ------------------------------------------------
  ipcMain.handle(
    BUILDER_CHANNELS.PICKER_ENTER,
    (_event, envelope: BuilderIpcEnvelope<EmptyPayload>) =>
      runEnvelope<EmptyPayload, void>(
        BUILDER_CHANNELS.PICKER_ENTER,
        envelope,
        async (sessionId) => {
          await picker.enterPicker(sessionId)
        }
      )
  )

  // ---- builder:picker:exit -------------------------------------------------
  ipcMain.handle(
    BUILDER_CHANNELS.PICKER_EXIT,
    (_event, envelope: BuilderIpcEnvelope<EmptyPayload>) =>
      runEnvelope<EmptyPayload, void>(BUILDER_CHANNELS.PICKER_EXIT, envelope, async (sessionId) => {
        await picker.exitPicker(sessionId)
      })
  )

  // ---- builder:inspect:node ------------------------------------------------
  ipcMain.handle(
    BUILDER_CHANNELS.INSPECT_NODE,
    (_event, envelope: BuilderIpcEnvelope<InspectNodeRequest>) =>
      runEnvelope<InspectNodeRequest, InspectNodeResponse>(
        BUILDER_CHANNELS.INSPECT_NODE,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          const element = await cdpInspect(session, req.backendNodeId, {
            withScreenshot: req.withScreenshot,
            withA11y: req.withA11y
          })

          if (element.source) {
            try {
              const SNIPPET_RADIUS = 7
              const content = await readFile(element.source.file, 'utf-8')
              const lines = content.split('\n')
              const center = element.source.line - 1
              const start = Math.max(0, center - SNIPPET_RADIUS)
              const end = Math.min(lines.length, center + SNIPPET_RADIUS + 1)
              element.sourceSnippet = lines
                .slice(start, end)
                .map((line, i) => {
                  const lineNum = start + i + 1
                  const marker = lineNum === element.source!.line ? '>' : ' '
                  return `${marker} ${String(lineNum).padStart(4)} | ${line}`
                })
                .join('\n')
            } catch {
              // File may not be readable (e.g. node_modules, deleted); skip.
            }
          }

          return element
        }
      )
  )

  // ---- builder:inspect:resolveEditable ------------------------------------
  ipcMain.handle(
    BUILDER_CHANNELS.INSPECT_RESOLVE_EDITABLE,
    (_event, envelope: BuilderIpcEnvelope<ResolveEditableRequest>) =>
      runEnvelope<ResolveEditableRequest, ResolveEditableResponse>(
        BUILDER_CHANNELS.INSPECT_RESOLVE_EDITABLE,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          return resolveEditableAncestor(session, req.backendNodeId)
        }
      )
  )

  // ---- builder:highlight ---------------------------------------------------
  ipcMain.handle(
    BUILDER_CHANNELS.HIGHLIGHT,
    (_event, envelope: BuilderIpcEnvelope<HighlightRequest>) =>
      runEnvelope<HighlightRequest, void>(
        BUILDER_CHANNELS.HIGHLIGHT,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          await cdpHighlight(session, req.backendNodeId)
        }
      )
  )

  // ---- builder:evaluate ---------------------------------------------------
  ipcMain.handle(
    BUILDER_CHANNELS.EVALUATE,
    (_event, envelope: BuilderIpcEnvelope<EvaluateRequest>) =>
      runEnvelope<EvaluateRequest, EvaluateResponse>(
        BUILDER_CHANNELS.EVALUATE,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          return cdpEvaluate(session, req)
        }
      )
  )

  // ---- builder:screenshot -------------------------------------------------
  ipcMain.handle(
    BUILDER_CHANNELS.SCREENSHOT,
    (_event, envelope: BuilderIpcEnvelope<ScreenshotRequest>) =>
      runEnvelope<ScreenshotRequest, ScreenshotResponse>(
        BUILDER_CHANNELS.SCREENSHOT,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          return cdpScreenshot(session, req)
        }
      )
  )

  // ---- builder:raw --------------------------------------------------------
  ipcMain.handle(BUILDER_CHANNELS.RAW, (_event, envelope: BuilderIpcEnvelope<RawRequest>) =>
    runEnvelope<RawRequest, RawResponse>(BUILDER_CHANNELS.RAW, envelope, async (sessionId, req) => {
      const result = await cdpRaw(buildCdpSession(sessionId), req.domain, req.method, req.params)
      return { result }
    })
  )
}
