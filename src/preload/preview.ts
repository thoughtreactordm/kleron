// =============================================================================
// Phase X — Preview Mode — preload bridge for the preview:* IPC namespace.
// =============================================================================
// Exposed at `window.kleron.preview` (see ./index.ts).
//
// Every request wraps a PreviewIpcEnvelope around its payload, generates a
// renderer-local correlation ID, and unwraps the PreviewIpcResult into either
// a resolved value or a thrown Error tagged with `previewError`. Push events
// are subscribed via the `on*` methods and return an unsubscribe function.
//
// Main-side ipcMain.handle wiring lands in the next WS-C card (CDP wrappers).
// Until then, requests will reject with a `no_session` / `internal` error,
// which is exactly the right behavior — the renderer composables can no-op
// while main is unwired.
// =============================================================================

import { ipcRenderer } from 'electron'

import {
  PREVIEW_CHANNELS,
  type PreviewChannel,
  type PreviewError,
  type PreviewIpcEnvelope,
  type PreviewIpcResult,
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
  type SessionCrashedEvent,
  type SessionHmrEvent,
  type SessionNavigatedEvent,
  type SessionSwappedEvent
} from '../shared/preview/types'
import {
  INSIGHTS_CHANNELS,
  type A11yAuditResult,
  type A11yHighlightRequest,
  type InsightsChannel,
  type InsightBatchItem
} from '../shared/preview/insights'
import {
  ANNOTATION_CHANNELS,
  type AnnotationChannel,
  type AnnotationDomPickedEvent,
  type AnnotationModeChangedEvent,
  type AnnotationTextCapturedEvent,
  type CaptureTextSelectionResponse,
  type ScrollToAnnotationRequest,
  type SetAnnotateModeRequest,
  type SyncAnnotationPinsRequest
} from '../shared/preview/annotations'
import {
  RECORDING_CHANNELS,
  type CleanupMicroRecordingRequest,
  type CommitMicroRecordingRequest,
  type CommitMicroRecordingResponse,
  type DiscardMicroRecordingRequest,
  type GetRecordingFrameRequest,
  type MicroRecordingFrameData,
  type ReadRecordingFrameDataUriRequest,
  type ReadRecordingFrameDataUriResponse,
  type RecordingChannel,
  type RecordingProgressEvent,
  type RecordingRegionCancelledEvent,
  type RecordingRegionSelectedEvent,
  type RecordingStoppedEvent,
  type StartMicroRecordingRequest,
  type StartMicroRecordingResponse,
  type StartRecordingRegionSelectRequest,
  type StopMicroRecordingResponse
} from '../shared/preview/recording'

/**
 * Wraps a typed Error around a PreviewError so consumers can either catch by
 * message or inspect the discriminated `previewError.code`.
 */
export interface PreviewRequestError extends Error {
  previewError: PreviewError
}

type AnyPreviewChannel = PreviewChannel | InsightsChannel | AnnotationChannel | RecordingChannel

function makeError(channel: AnyPreviewChannel, error: PreviewError): PreviewRequestError {
  const err = new Error(`[${channel}] ${error.code}: ${error.message}`) as PreviewRequestError
  err.previewError = error
  return err
}

async function request<TRequest, TResponse>(
  channel: AnyPreviewChannel,
  sessionId: string,
  payload: TRequest
): Promise<TResponse> {
  const envelope: PreviewIpcEnvelope<TRequest> = {
    correlationId: globalThis.crypto.randomUUID(),
    sessionId,
    payload
  }
  const result = (await ipcRenderer.invoke(channel, envelope)) as
    PreviewIpcResult<TResponse> | undefined

  if (!result) {
    throw makeError(channel, {
      code: 'internal',
      message: 'main returned no PreviewIpcResult envelope'
    })
  }
  if (result.ok !== true) {
    throw makeError(channel, result.error)
  }
  return result.value
}

function subscribe<P>(channel: AnyPreviewChannel, callback: (payload: P) => void): () => void {
  const handler = (_: unknown, payload: P): void => callback(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

/**
 * Typed surface exposed at `window.kleron.preview`. Every method is
 * scoped by `sessionId` so the main process can route the request to the
 * correct PreviewSession and silently drop late responses against a stale
 * sessionEpoch.
 */
export interface PreviewApi {
  // Picker mode
  enterPickerMode(sessionId: string): Promise<void>
  exitPickerMode(sessionId: string): Promise<void>

  // Selection resolution
  inspectNode(sessionId: string, req: InspectNodeRequest): Promise<InspectNodeResponse>
  resolveEditableAncestor(
    sessionId: string,
    req: ResolveEditableRequest
  ): Promise<ResolveEditableResponse>

  // Thin CDP wrappers
  screenshot(sessionId: string, req: ScreenshotRequest): Promise<ScreenshotResponse>
  evaluate<T = unknown>(sessionId: string, req: EvaluateRequest): Promise<EvaluateResponse<T>>
  highlight(sessionId: string, req: HighlightRequest): Promise<void>

  // Raw escape hatch — payload contract owned by the caller
  raw<T = unknown>(sessionId: string, req: RawRequest): Promise<RawResponse<T>>

  // Insights (WS-E, BR5)
  insightsEnable(sessionId: string): Promise<void>
  insightsDisable(sessionId: string): Promise<void>
  runA11yAudit(sessionId: string): Promise<A11yAuditResult>
  highlightA11yTarget(sessionId: string, req: A11yHighlightRequest): Promise<void>

  // Browser Review Tray annotations (WS66-4, BR6 & BR7)
  setAnnotateMode(sessionId: string, req: SetAnnotateModeRequest): Promise<void>
  captureTextSelection(sessionId: string): Promise<CaptureTextSelectionResponse>
  syncAnnotationPins(sessionId: string, req: SyncAnnotationPinsRequest): Promise<void>
  scrollToAnnotationTarget(sessionId: string, req: ScrollToAnnotationRequest): Promise<void>

  // Browser micro-recordings (WS66-5, BR8)
  startRecordingRegionSelect(
    sessionId: string,
    req: StartRecordingRegionSelectRequest
  ): Promise<void>
  cancelRecordingRegionSelect(sessionId: string): Promise<void>
  startMicroRecording(
    sessionId: string,
    req: StartMicroRecordingRequest
  ): Promise<StartMicroRecordingResponse>
  stopMicroRecording(sessionId: string): Promise<StopMicroRecordingResponse>
  cancelMicroRecording(sessionId: string): Promise<void>
  getRecordingFrame(
    sessionId: string,
    req: GetRecordingFrameRequest
  ): Promise<MicroRecordingFrameData>
  commitMicroRecording(
    sessionId: string,
    req: CommitMicroRecordingRequest
  ): Promise<CommitMicroRecordingResponse>
  discardMicroRecording(sessionId: string, req: DiscardMicroRecordingRequest): Promise<void>
  cleanupMicroRecording(recordingId: string): Promise<void>
  readRecordingFrameDataUri(
    recordingId: string,
    imagePath: string
  ): Promise<ReadRecordingFrameDataUriResponse>

  // Push-event subscriptions — return unsubscribe
  onPickerHover(callback: (event: PickerHoverEvent) => void): () => void
  onPickerPick(callback: (event: PickerPickEvent) => void): () => void
  onSessionNavigated(callback: (event: SessionNavigatedEvent) => void): () => void
  onSessionHmr(callback: (event: SessionHmrEvent) => void): () => void
  onSessionCrashed(callback: (event: SessionCrashedEvent) => void): () => void
  onSessionSwapped(callback: (event: SessionSwappedEvent) => void): () => void
  /** Events and in-place updates, in emission order, coalesced by main. */
  onInsightBatch(callback: (items: InsightBatchItem[]) => void): () => void
  onAnnotationDomPicked(callback: (event: AnnotationDomPickedEvent) => void): () => void
  onAnnotationTextCaptured(callback: (event: AnnotationTextCapturedEvent) => void): () => void
  onAnnotationModeChanged(callback: (event: AnnotationModeChangedEvent) => void): () => void
  onRecordingRegionSelected(callback: (event: RecordingRegionSelectedEvent) => void): () => void
  onRecordingRegionCancelled(callback: (event: RecordingRegionCancelledEvent) => void): () => void
  onRecordingProgress(callback: (event: RecordingProgressEvent) => void): () => void
  onRecordingStopped(callback: (event: RecordingStoppedEvent) => void): () => void
}

export const previewApi: PreviewApi = {
  enterPickerMode: (sessionId) =>
    request<Record<string, never>, void>(PREVIEW_CHANNELS.PICKER_ENTER, sessionId, {}),
  exitPickerMode: (sessionId) =>
    request<Record<string, never>, void>(PREVIEW_CHANNELS.PICKER_EXIT, sessionId, {}),

  inspectNode: (sessionId, req) =>
    request<InspectNodeRequest, InspectNodeResponse>(PREVIEW_CHANNELS.INSPECT_NODE, sessionId, req),
  resolveEditableAncestor: (sessionId, req) =>
    request<ResolveEditableRequest, ResolveEditableResponse>(
      PREVIEW_CHANNELS.INSPECT_RESOLVE_EDITABLE,
      sessionId,
      req
    ),

  screenshot: (sessionId, req) =>
    request<ScreenshotRequest, ScreenshotResponse>(PREVIEW_CHANNELS.SCREENSHOT, sessionId, req),
  evaluate: <T = unknown>(sessionId: string, req: EvaluateRequest) =>
    request<EvaluateRequest, EvaluateResponse<T>>(PREVIEW_CHANNELS.EVALUATE, sessionId, req),
  highlight: (sessionId, req) =>
    request<HighlightRequest, void>(PREVIEW_CHANNELS.HIGHLIGHT, sessionId, req),

  raw: <T = unknown>(sessionId: string, req: RawRequest) =>
    request<RawRequest, RawResponse<T>>(PREVIEW_CHANNELS.RAW, sessionId, req),

  // Insights (WS-E, BR5)
  insightsEnable: (sessionId) =>
    request<Record<string, never>, void>(INSIGHTS_CHANNELS.ENABLE, sessionId, {}),
  insightsDisable: (sessionId) =>
    request<Record<string, never>, void>(INSIGHTS_CHANNELS.DISABLE, sessionId, {}),
  runA11yAudit: (sessionId) =>
    request<Record<string, never>, A11yAuditResult>(
      INSIGHTS_CHANNELS.RUN_A11Y_AUDIT,
      sessionId,
      {}
    ),
  highlightA11yTarget: (sessionId, req) =>
    request<A11yHighlightRequest, void>(INSIGHTS_CHANNELS.HIGHLIGHT_A11Y_TARGET, sessionId, req),

  // Browser Review Tray annotations (WS66-4, BR6 & BR7)
  setAnnotateMode: (sessionId, req) =>
    request<SetAnnotateModeRequest, void>(ANNOTATION_CHANNELS.SET_MODE, sessionId, req),
  captureTextSelection: (sessionId) =>
    request<Record<string, never>, CaptureTextSelectionResponse>(
      ANNOTATION_CHANNELS.CAPTURE_TEXT_SELECTION,
      sessionId,
      {}
    ),
  syncAnnotationPins: (sessionId, req) =>
    request<SyncAnnotationPinsRequest, void>(ANNOTATION_CHANNELS.SYNC_PINS, sessionId, req),
  scrollToAnnotationTarget: (sessionId, req) =>
    request<ScrollToAnnotationRequest, void>(ANNOTATION_CHANNELS.SCROLL_TO_TARGET, sessionId, req),

  // Browser micro-recordings (WS66-5, BR8)
  startRecordingRegionSelect: (sessionId, req) =>
    request<StartRecordingRegionSelectRequest, void>(
      RECORDING_CHANNELS.START_REGION_SELECT,
      sessionId,
      req
    ),
  cancelRecordingRegionSelect: (sessionId) =>
    request<Record<string, never>, void>(RECORDING_CHANNELS.CANCEL_REGION_SELECT, sessionId, {}),
  startMicroRecording: (sessionId, req) =>
    request<StartMicroRecordingRequest, StartMicroRecordingResponse>(
      RECORDING_CHANNELS.START,
      sessionId,
      req
    ),
  stopMicroRecording: (sessionId) =>
    request<Record<string, never>, StopMicroRecordingResponse>(
      RECORDING_CHANNELS.STOP,
      sessionId,
      {}
    ),
  cancelMicroRecording: (sessionId) =>
    request<Record<string, never>, void>(RECORDING_CHANNELS.CANCEL, sessionId, {}),
  getRecordingFrame: (sessionId, req) =>
    request<GetRecordingFrameRequest, MicroRecordingFrameData>(
      RECORDING_CHANNELS.GET_FRAME,
      sessionId,
      req
    ),
  commitMicroRecording: (sessionId, req) =>
    request<CommitMicroRecordingRequest, CommitMicroRecordingResponse>(
      RECORDING_CHANNELS.COMMIT,
      sessionId,
      req
    ),
  discardMicroRecording: (sessionId, req) =>
    request<DiscardMicroRecordingRequest, void>(RECORDING_CHANNELS.DISCARD, sessionId, req),
  cleanupMicroRecording: (recordingId) =>
    request<CleanupMicroRecordingRequest, void>(RECORDING_CHANNELS.CLEANUP, '', { recordingId }),
  readRecordingFrameDataUri: (recordingId, imagePath) =>
    request<ReadRecordingFrameDataUriRequest, ReadRecordingFrameDataUriResponse>(
      RECORDING_CHANNELS.READ_FRAME_DATA_URI,
      '',
      { recordingId, imagePath }
    ),

  onPickerHover: (cb) => subscribe(PREVIEW_CHANNELS.PICKER_HOVER, cb),
  onPickerPick: (cb) => subscribe(PREVIEW_CHANNELS.PICKER_PICK, cb),
  onSessionNavigated: (cb) => subscribe(PREVIEW_CHANNELS.SESSION_NAVIGATED, cb),
  onSessionHmr: (cb) => subscribe(PREVIEW_CHANNELS.SESSION_HMR, cb),
  onSessionCrashed: (cb) => subscribe(PREVIEW_CHANNELS.SESSION_CRASHED, cb),
  onSessionSwapped: (cb) => subscribe(PREVIEW_CHANNELS.SESSION_SWAPPED, cb),
  onInsightBatch: (cb) => subscribe(INSIGHTS_CHANNELS.BATCH, cb),
  onAnnotationDomPicked: (cb) => subscribe(ANNOTATION_CHANNELS.DOM_PICKED, cb),
  onAnnotationTextCaptured: (cb) => subscribe(ANNOTATION_CHANNELS.TEXT_CAPTURED, cb),
  onAnnotationModeChanged: (cb) => subscribe(ANNOTATION_CHANNELS.MODE_CHANGED, cb),
  onRecordingRegionSelected: (cb) => subscribe(RECORDING_CHANNELS.REGION_SELECTED, cb),
  onRecordingRegionCancelled: (cb) => subscribe(RECORDING_CHANNELS.REGION_CANCELLED, cb),
  onRecordingProgress: (cb) => subscribe(RECORDING_CHANNELS.PROGRESS, cb),
  onRecordingStopped: (cb) => subscribe(RECORDING_CHANNELS.STOPPED, cb)
}
