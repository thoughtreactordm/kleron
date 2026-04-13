// =============================================================================
// Phase X — Builder Mode — preload bridge for the builder:* IPC namespace.
// =============================================================================
// Exposed at `window.allurbase.builder` (see ./index.ts).
//
// Every request wraps a BuilderIpcEnvelope around its payload, generates a
// renderer-local correlation ID, and unwraps the BuilderIpcResult into either
// a resolved value or a thrown Error tagged with `builderError`. Push events
// are subscribed via the `on*` methods and return an unsubscribe function.
//
// Main-side ipcMain.handle wiring lands in the next WS-C card (CDP wrappers).
// Until then, requests will reject with a `no_session` / `internal` error,
// which is exactly the right behavior — the renderer composables can no-op
// while main is unwired.
// =============================================================================

import { ipcRenderer } from 'electron'
import { randomUUID } from 'crypto'

import {
  BUILDER_CHANNELS,
  type BuilderChannel,
  type BuilderError,
  type BuilderIpcEnvelope,
  type BuilderIpcResult,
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
} from '../shared/builder/types'
import type {
  ApplyResult,
  CapabilityTier,
  ProposeEditInput,
  ProposeEditResult,
  UndoResult
} from '../shared/builder/types/proposeEdit'
import {
  INSIGHTS_CHANNELS,
  type InsightsChannel,
  type InsightEvent,
  type InsightEventUpdate
} from '../shared/builder/insights'

/**
 * Wraps a typed Error around a BuilderError so consumers can either catch by
 * message or inspect the discriminated `builderError.code`.
 */
export interface BuilderRequestError extends Error {
  builderError: BuilderError
}

function makeError(
  channel: BuilderChannel | InsightsChannel,
  error: BuilderError
): BuilderRequestError {
  const err = new Error(`[${channel}] ${error.code}: ${error.message}`) as BuilderRequestError
  err.builderError = error
  return err
}

async function request<TRequest, TResponse>(
  channel: BuilderChannel | InsightsChannel,
  sessionId: string,
  payload: TRequest
): Promise<TResponse> {
  const envelope: BuilderIpcEnvelope<TRequest> = {
    correlationId: randomUUID(),
    sessionId,
    payload
  }
  const result = (await ipcRenderer.invoke(channel, envelope)) as
    | BuilderIpcResult<TResponse>
    | undefined

  if (!result) {
    throw makeError(channel, {
      code: 'internal',
      message: 'main returned no BuilderIpcResult envelope'
    })
  }
  if (result.ok !== true) {
    throw makeError(channel, result.error)
  }
  return result.value
}

function subscribe<P>(
  channel: BuilderChannel | InsightsChannel,
  callback: (payload: P) => void
): () => void {
  const handler = (_: unknown, payload: P): void => callback(payload)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}

/**
 * Typed surface exposed at `window.allurbase.builder`. Every method is
 * scoped by `sessionId` so the main process can route the request to the
 * correct PreviewSession and silently drop late responses against a stale
 * sessionEpoch.
 */
export interface BuilderApi {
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

  // Proposal lifecycle (WS-D — Live Edit Engine & Diff Gate)
  proposeEdit(
    sessionId: string,
    input: ProposeEditInput,
    selectionId: string,
    activeTier: CapabilityTier
  ): Promise<ProposeEditResult>
  applyProposal(sessionId: string, proposalId: string): Promise<ApplyResult>
  discardProposal(sessionId: string, proposalId: string): Promise<void>
  refineProposal(sessionId: string, proposalId: string): Promise<void>
  undoLastProposal(sessionId: string, proposalId: string): Promise<UndoResult>
  upgradeTier(
    sessionId: string,
    proposalId: string,
    newTier: CapabilityTier,
    selectionId: string
  ): Promise<void>

  // Insights (WS-E)
  insightsEnable(sessionId: string): Promise<void>
  insightsDisable(sessionId: string): Promise<void>

  // Push-event subscriptions — return unsubscribe
  onPickerHover(callback: (event: PickerHoverEvent) => void): () => void
  onPickerPick(callback: (event: PickerPickEvent) => void): () => void
  onSessionNavigated(callback: (event: SessionNavigatedEvent) => void): () => void
  onSessionHmr(callback: (event: SessionHmrEvent) => void): () => void
  onSessionCrashed(callback: (event: SessionCrashedEvent) => void): () => void
  onSessionSwapped(callback: (event: SessionSwappedEvent) => void): () => void
  onInsightEvent(callback: (event: InsightEvent) => void): () => void
  onInsightEventUpdate(callback: (update: InsightEventUpdate) => void): () => void
}

export const builderApi: BuilderApi = {
  enterPickerMode: (sessionId) =>
    request<Record<string, never>, void>(BUILDER_CHANNELS.PICKER_ENTER, sessionId, {}),
  exitPickerMode: (sessionId) =>
    request<Record<string, never>, void>(BUILDER_CHANNELS.PICKER_EXIT, sessionId, {}),

  inspectNode: (sessionId, req) =>
    request<InspectNodeRequest, InspectNodeResponse>(BUILDER_CHANNELS.INSPECT_NODE, sessionId, req),
  resolveEditableAncestor: (sessionId, req) =>
    request<ResolveEditableRequest, ResolveEditableResponse>(
      BUILDER_CHANNELS.INSPECT_RESOLVE_EDITABLE,
      sessionId,
      req
    ),

  screenshot: (sessionId, req) =>
    request<ScreenshotRequest, ScreenshotResponse>(BUILDER_CHANNELS.SCREENSHOT, sessionId, req),
  evaluate: <T = unknown>(sessionId: string, req: EvaluateRequest) =>
    request<EvaluateRequest, EvaluateResponse<T>>(BUILDER_CHANNELS.EVALUATE, sessionId, req),
  highlight: (sessionId, req) =>
    request<HighlightRequest, void>(BUILDER_CHANNELS.HIGHLIGHT, sessionId, req),

  raw: <T = unknown>(sessionId: string, req: RawRequest) =>
    request<RawRequest, RawResponse<T>>(BUILDER_CHANNELS.RAW, sessionId, req),

  // Proposal lifecycle (WS-D)
  proposeEdit: (sessionId, input, selectionId, activeTier) =>
    request<
      { input: ProposeEditInput; selectionId: string; activeTier: CapabilityTier },
      ProposeEditResult
    >(BUILDER_CHANNELS.PROPOSE_EDIT, sessionId, { input, selectionId, activeTier }),
  applyProposal: (sessionId, proposalId) =>
    request<{ proposalId: string }, ApplyResult>(BUILDER_CHANNELS.APPLY_PROPOSAL, sessionId, {
      proposalId
    }),
  discardProposal: (sessionId, proposalId) =>
    request<{ proposalId: string }, void>(BUILDER_CHANNELS.DISCARD_PROPOSAL, sessionId, {
      proposalId
    }),
  refineProposal: (sessionId, proposalId) =>
    request<{ proposalId: string }, void>(BUILDER_CHANNELS.REFINE_PROPOSAL, sessionId, {
      proposalId
    }),
  undoLastProposal: (sessionId, proposalId) =>
    request<{ proposalId: string }, UndoResult>(BUILDER_CHANNELS.UNDO_LAST_PROPOSAL, sessionId, {
      proposalId
    }),
  upgradeTier: (sessionId, proposalId, newTier, selectionId) =>
    request<{ proposalId: string; newTier: CapabilityTier; selectionId: string }, void>(
      BUILDER_CHANNELS.UPGRADE_TIER,
      sessionId,
      { proposalId, newTier, selectionId }
    ),

  // Insights (WS-E)
  insightsEnable: (sessionId) =>
    request<Record<string, never>, void>(INSIGHTS_CHANNELS.ENABLE, sessionId, {}),
  insightsDisable: (sessionId) =>
    request<Record<string, never>, void>(INSIGHTS_CHANNELS.DISABLE, sessionId, {}),

  onPickerHover: (cb) => subscribe(BUILDER_CHANNELS.PICKER_HOVER, cb),
  onPickerPick: (cb) => subscribe(BUILDER_CHANNELS.PICKER_PICK, cb),
  onSessionNavigated: (cb) => subscribe(BUILDER_CHANNELS.SESSION_NAVIGATED, cb),
  onSessionHmr: (cb) => subscribe(BUILDER_CHANNELS.SESSION_HMR, cb),
  onSessionCrashed: (cb) => subscribe(BUILDER_CHANNELS.SESSION_CRASHED, cb),
  onSessionSwapped: (cb) => subscribe(BUILDER_CHANNELS.SESSION_SWAPPED, cb),
  onInsightEvent: (cb) => subscribe(INSIGHTS_CHANNELS.EVENT, cb),
  onInsightEventUpdate: (cb) => subscribe(INSIGHTS_CHANNELS.EVENT_UPDATE, cb)
}
