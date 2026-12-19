// =============================================================================
// Phase X — Preview Mode — Inspector IPC handlers (WS-C)
// =============================================================================
// Registers the envelope-based `preview:*` channels that make the element
// picker and selection resolution work end-to-end:
//
//   preview:picker:enter           — request → void
//   preview:picker:exit            — request → void
//   preview:inspect:node           — request → SelectedElement
//   preview:inspect:resolveEditable — request → ResolveEditableResponse
//
// And these push events (main → renderer):
//
//   preview:picker:hover           — { backendNodeId, boundingBox }
//   preview:picker:pick            — { backendNodeId }
//
// Every request is wrapped in a PreviewIpcEnvelope and unwrapped into a
// PreviewIpcResult<T> with a correlationId echo. Errors never throw across
// the IPC boundary — they are classified into a `PreviewError` code by the
// `toPreviewError` helper from the CDP wrappers and returned as `ok: false`.
//
// The raw CDP wrappers (screenshot, evaluate, highlight, raw) are owned by
// a follow-up card and land in a sibling file when the consumers for them
// start mattering. Keeping them out of here means this file is exactly the
// "what the picker needs to work" slice of the WS-C IPC surface.
//
// Reference: WS-C — CDP Bridge & Selection Store §preview:* IPC channel taxonomy.
// =============================================================================

import { readFile } from 'node:fs/promises'
import { BrowserWindow, ipcMain } from 'electron'
import {
  PREVIEW_CHANNELS,
  type PreviewIpcEnvelope,
  type PreviewIpcResult,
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
  type ScreenshotResponse,
  type SessionNavigatedEvent
} from '@shared/preview/types'
import {
  ANNOTATION_CHANNELS,
  type CaptureTextSelectionResponse,
  type ScrollToAnnotationRequest,
  type SetAnnotateModeRequest,
  type SyncAnnotationPinsRequest
} from '@shared/preview/annotations'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import {
  evaluate as cdpEvaluate,
  highlight as cdpHighlight,
  inspect as cdpInspect,
  raw as cdpRaw,
  screenshot as cdpScreenshot,
  toPreviewError,
  type CdpSession
} from '../preview/cdp-wrappers'
import { resolveEditableAncestor } from '../preview/resolve-editable-ancestor'
import { PickerController, type PickerEventSink } from '../preview/picker'
import { BrowserAnnotationController } from '../preview/annotationController'
import { throttleProgress } from '../util/throttleProgress'
import { BATCH_WINDOW_MS } from '../services/windowBroadcast'

// -----------------------------------------------------------------------------
// Envelope helpers
// -----------------------------------------------------------------------------

/**
 * Run a typed envelope handler and pack the result (or a classified error)
 * into a `PreviewIpcResult<T>`. The outer IPC boundary MUST always resolve
 * with a result object — never reject — so the preload bridge can unwrap
 * `ok: false` into a thrown tagged Error and the store sees a discriminated
 * value either way.
 */
async function runEnvelope<TReq, TRes>(
  channel: string,
  envelope: PreviewIpcEnvelope<TReq>,
  handler: (sessionId: string, payload: TReq) => Promise<TRes>
): Promise<PreviewIpcResult<TRes>> {
  try {
    const value = await handler(envelope.sessionId, envelope.payload)
    return { correlationId: envelope.correlationId, ok: true, value }
  } catch (e) {
    // Log the full error (stack + nested detail) in the main-process console
    // so failures don't vanish into the IPC ok:false envelope. The renderer
    // store only receives the short `.message` via PreviewError.

    console.error(
      `[previewInspectorIpc] ${channel} failed (session=${envelope.sessionId}, correlationId=${envelope.correlationId}):`,
      e
    )
    const tagged = toPreviewError(e, 'internal')
    return {
      correlationId: envelope.correlationId,
      ok: false,
      error: tagged.previewError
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
 * as a `no_session` PreviewError via toPreviewError's string heuristics.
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

export function registerPreviewInspectorHandlers(getMainWindow: () => BrowserWindow | null): void {
  if (registered) return
  registered = true

  const manager = getPreviewSessionManager()

  // Sweeping the pointer across a page fires a hover per element crossed: at
  // most one reaches the renderer per frame, and the last one always does
  // (WS48-5).
  const hover = throttleProgress(
    (event: PickerHoverEvent) => {
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      window.webContents.send(PREVIEW_CHANNELS.PICKER_HOVER, event)
    },
    { intervalMs: BATCH_WINDOW_MS, trailing: true }
  )

  let annotations: BrowserAnnotationController | null = null

  const annotateHover = throttleProgress(
    (payload: { sessionId: string; backendNodeId: number }) => {
      void annotations?.handleMultiDomHover(payload.sessionId, payload.backendNodeId)
    },
    { intervalMs: BATCH_WINDOW_MS, trailing: true }
  )

  // Push-event sink: the picker controller calls these when Overlay events
  // fire; single-pick events forward to `preview:picker:pick` while multi-pick
  // events flow to `BrowserAnnotationController` (keeping WS-C single-pick
  // ContextCard creation cleanly separated from WS66-4 Annotate Mode).
  const sink: PickerEventSink = {
    onHover(payload) {
      if (annotations?.getMode(payload.sessionId) === 'dom') {
        annotateHover.push(payload)
      }
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      // The picker controller only carries a backendNodeId today; the
      // charter's PickerHoverEvent also has a boundingBox. We fill a zero
      // rect here — the disclosure UI doesn't render it and a hot-path
      // DOM.getBoxModel per hover would double the CDP round-trip cost for
      // no user-visible win. When the insights strip needs it, upgrade to
      // a batched box-model fetch.
      const event: PickerHoverEvent = {
        sessionId: payload.sessionId,
        backendNodeId: payload.backendNodeId,
        boundingBox: { x: 0, y: 0, width: 0, height: 0 }
      }
      hover.push(event)
    },
    onPick(payload) {
      if (payload.multi) {
        void annotations?.handleMultiDomPick(payload.sessionId, payload.backendNodeId)
        return
      }
      // The held hover lands before the pick, never after it.
      hover.flush()
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      const event: PickerPickEvent = {
        sessionId: payload.sessionId,
        backendNodeId: payload.backendNodeId
      }
      window.webContents.send(PREVIEW_CHANNELS.PICKER_PICK, event)
    }
  }

  const picker = new PickerController(manager, sink)
  annotations = new BrowserAnnotationController(manager, picker, {
    onDomPicked(event) {
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      window.webContents.send(ANNOTATION_CHANNELS.DOM_PICKED, event)
    },
    onTextCaptured(event) {
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      window.webContents.send(ANNOTATION_CHANNELS.TEXT_CAPTURED, event)
    },
    onModeChanged(event) {
      const window = getMainWindow()
      if (!window || window.isDestroyed()) return
      window.webContents.send(ANNOTATION_CHANNELS.MODE_CHANGED, event)
    }
  })

  // Clean up picker & annotation state on session crash or view teardown so a
  // re-entered session starts picking from scratch.
  manager.on('session:crashed', (data: { session: { id: string } }) => {
    picker.forget(data.session.id)
    annotations.forget(data.session.id)
  })
  manager.on('session:view-disposed', (data: { sessionId: string }) => {
    picker.forget(data.sessionId)
    annotations.forget(data.sessionId)
  })
  manager.on('session:tab-switched', (data: { sessionId: string }) => {
    picker.forget(data.sessionId)
    annotations.forget(data.sessionId)
  })

  // A navigation replaces the document: inspect mode and every nodeId die with
  // it (E11). Exit picking and tell the renderer, which drops its picking
  // state and re-resolves the selection by source.
  manager.on('session:navigated', (data: SessionNavigatedEvent) => {
    if (picker.isPicking(data.sessionId)) void picker.exitPicker(data.sessionId)
    annotations.handleNavigated(data.sessionId)
    const window = getMainWindow()
    if (!window || window.isDestroyed()) return
    const event: SessionNavigatedEvent = {
      sessionId: data.sessionId,
      ...(data.tabId ? { tabId: data.tabId } : {}),
      url: data.url,
      canGoBack: data.canGoBack,
      canGoForward: data.canGoForward
    }
    window.webContents.send(PREVIEW_CHANNELS.SESSION_NAVIGATED, event)
  })

  // ---- preview:picker:enter ------------------------------------------------
  ipcMain.handle(
    PREVIEW_CHANNELS.PICKER_ENTER,
    (_event, envelope: PreviewIpcEnvelope<EmptyPayload>) =>
      runEnvelope<EmptyPayload, void>(
        PREVIEW_CHANNELS.PICKER_ENTER,
        envelope,
        async (sessionId) => {
          await picker.enterPicker(sessionId)
        }
      )
  )

  // ---- preview:picker:exit -------------------------------------------------
  ipcMain.handle(
    PREVIEW_CHANNELS.PICKER_EXIT,
    (_event, envelope: PreviewIpcEnvelope<EmptyPayload>) =>
      runEnvelope<EmptyPayload, void>(PREVIEW_CHANNELS.PICKER_EXIT, envelope, async (sessionId) => {
        await picker.exitPicker(sessionId)
      })
  )

  // ---- preview:inspect:node ------------------------------------------------
  ipcMain.handle(
    PREVIEW_CHANNELS.INSPECT_NODE,
    (_event, envelope: PreviewIpcEnvelope<InspectNodeRequest>) =>
      runEnvelope<InspectNodeRequest, InspectNodeResponse>(
        PREVIEW_CHANNELS.INSPECT_NODE,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          // Computed styles come back empty unless CSS is enabled, after DOM (E4).
          await manager.enableDomain(sessionId, 'DOM', 'inspector')
          await manager.enableDomain(sessionId, 'CSS', 'inspector')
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

  // ---- preview:inspect:resolveEditable ------------------------------------
  ipcMain.handle(
    PREVIEW_CHANNELS.INSPECT_RESOLVE_EDITABLE,
    (_event, envelope: PreviewIpcEnvelope<ResolveEditableRequest>) =>
      runEnvelope<ResolveEditableRequest, ResolveEditableResponse>(
        PREVIEW_CHANNELS.INSPECT_RESOLVE_EDITABLE,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          return resolveEditableAncestor(session, req.backendNodeId)
        }
      )
  )

  // ---- preview:highlight ---------------------------------------------------
  ipcMain.handle(
    PREVIEW_CHANNELS.HIGHLIGHT,
    (_event, envelope: PreviewIpcEnvelope<HighlightRequest>) =>
      runEnvelope<HighlightRequest, void>(
        PREVIEW_CHANNELS.HIGHLIGHT,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          await cdpHighlight(session, req.backendNodeId)
        }
      )
  )

  // ---- preview:evaluate ---------------------------------------------------
  ipcMain.handle(
    PREVIEW_CHANNELS.EVALUATE,
    (_event, envelope: PreviewIpcEnvelope<EvaluateRequest>) =>
      runEnvelope<EvaluateRequest, EvaluateResponse>(
        PREVIEW_CHANNELS.EVALUATE,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          return cdpEvaluate(session, req)
        }
      )
  )

  // ---- preview:screenshot -------------------------------------------------
  ipcMain.handle(
    PREVIEW_CHANNELS.SCREENSHOT,
    (_event, envelope: PreviewIpcEnvelope<ScreenshotRequest>) =>
      runEnvelope<ScreenshotRequest, ScreenshotResponse>(
        PREVIEW_CHANNELS.SCREENSHOT,
        envelope,
        async (sessionId, req) => {
          const session = buildCdpSession(sessionId)
          return cdpScreenshot(session, req)
        }
      )
  )

  // ---- preview:raw --------------------------------------------------------
  ipcMain.handle(PREVIEW_CHANNELS.RAW, (_event, envelope: PreviewIpcEnvelope<RawRequest>) =>
    runEnvelope<RawRequest, RawResponse>(PREVIEW_CHANNELS.RAW, envelope, async (sessionId, req) => {
      const result = await cdpRaw(buildCdpSession(sessionId), req.domain, req.method, req.params)
      return { result }
    })
  )

  // ---- preview:annotate:setMode -------------------------------------------
  ipcMain.handle(
    ANNOTATION_CHANNELS.SET_MODE,
    (_event, envelope: PreviewIpcEnvelope<SetAnnotateModeRequest>) =>
      runEnvelope<SetAnnotateModeRequest, void>(
        ANNOTATION_CHANNELS.SET_MODE,
        envelope,
        async (sessionId, req) => {
          await annotations.setMode(sessionId, req.mode, req.theme)
        }
      )
  )

  // ---- preview:annotate:captureTextSelection ------------------------------
  ipcMain.handle(
    ANNOTATION_CHANNELS.CAPTURE_TEXT_SELECTION,
    (_event, envelope: PreviewIpcEnvelope<EmptyPayload>) =>
      runEnvelope<EmptyPayload, CaptureTextSelectionResponse>(
        ANNOTATION_CHANNELS.CAPTURE_TEXT_SELECTION,
        envelope,
        async (sessionId) => {
          const capture = await annotations.captureCurrentTextSelection(sessionId)
          return { capture }
        }
      )
  )

  // ---- preview:annotate:syncPins ------------------------------------------
  ipcMain.handle(
    ANNOTATION_CHANNELS.SYNC_PINS,
    (_event, envelope: PreviewIpcEnvelope<SyncAnnotationPinsRequest>) =>
      runEnvelope<SyncAnnotationPinsRequest, void>(
        ANNOTATION_CHANNELS.SYNC_PINS,
        envelope,
        async (sessionId, req) => {
          await annotations.syncPins(sessionId, req.pins, req.theme)
        }
      )
  )

  // ---- preview:annotate:scrollToTarget ------------------------------------
  ipcMain.handle(
    ANNOTATION_CHANNELS.SCROLL_TO_TARGET,
    (_event, envelope: PreviewIpcEnvelope<ScrollToAnnotationRequest>) =>
      runEnvelope<ScrollToAnnotationRequest, void>(
        ANNOTATION_CHANNELS.SCROLL_TO_TARGET,
        envelope,
        async (sessionId, req) => {
          await annotations.scrollToTarget(sessionId, req)
        }
      )
  )
}
