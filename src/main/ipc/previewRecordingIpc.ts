// =============================================================================
// Browser Micro-Recording IPC Handlers (WS66-5, BR8)
// =============================================================================
// Envelope-based IPC handlers matching `previewInspectorIpc.ts` for viewport
// and marquee-region micro-recordings, scrubber frame access, commit, discard,
// cleanup, and committed frame reads.
// =============================================================================

import { BrowserWindow, ipcMain } from 'electron'
import type { PreviewIpcEnvelope, PreviewIpcResult } from '@shared/preview/types'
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
  type StartMicroRecordingRequest,
  type StartMicroRecordingResponse,
  type StartRecordingRegionSelectRequest,
  type StopMicroRecordingResponse
} from '@shared/preview/recording'
import { toPreviewError } from '../preview/cdp-wrappers'
import { getInsightsBridge } from '../preview/InsightsBridge'
import { getPreviewSessionManager } from '../preview/PreviewSessionManager'
import {
  createPreviewRecordingController,
  type MicroRecordingController
} from '../preview/microRecordingController'

async function runEnvelope<TReq, TRes>(
  channel: string,
  envelope: PreviewIpcEnvelope<TReq>,
  handler: (sessionId: string, payload: TReq) => Promise<TRes>
): Promise<PreviewIpcResult<TRes>> {
  try {
    const value = await handler(envelope.sessionId, envelope.payload)
    return { correlationId: envelope.correlationId, ok: true, value }
  } catch (e) {
    console.error(
      `[previewRecordingIpc] ${channel} failed (session=${envelope.sessionId}, correlationId=${envelope.correlationId}):`,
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

let registered = false
let controller: MicroRecordingController | null = null

export function registerPreviewRecordingHandlers(getMainWindow: () => BrowserWindow | null): void {
  if (registered) return
  registered = true

  const manager = getPreviewSessionManager()
  const recordingController = createPreviewRecordingController(
    manager,
    {
      onRegionSelected(event) {
        const window = getMainWindow()
        if (!window || window.isDestroyed()) return
        window.webContents.send(RECORDING_CHANNELS.REGION_SELECTED, event)
      },
      onRegionCancelled(event) {
        const window = getMainWindow()
        if (!window || window.isDestroyed()) return
        window.webContents.send(RECORDING_CHANNELS.REGION_CANCELLED, event)
      },
      onProgress(event) {
        const window = getMainWindow()
        if (!window || window.isDestroyed()) return
        window.webContents.send(RECORDING_CHANNELS.PROGRESS, event)
      },
      onStopped(event) {
        const window = getMainWindow()
        if (!window || window.isDestroyed()) return
        window.webContents.send(RECORDING_CHANNELS.STOPPED, event)
      }
    },
    () => {
      try {
        return getInsightsBridge()
      } catch {
        // Insights bridge may not be initialized in edge boot orders.
        return null
      }
    }
  )
  controller = recordingController

  manager.on('session:navigated', (data: { sessionId: string }) => {
    recordingController.handleNavigated(data.sessionId)
  })
  manager.on('session:tab-switched', (data: { sessionId: string }) => {
    recordingController.handleTabSwitched(data.sessionId)
  })
  manager.on('session:crashed', (data: { session: { id: string } }) => {
    recordingController.handleSessionDisposed(data.session.id)
  })
  manager.on('session:view-disposed', (data: { sessionId: string }) => {
    recordingController.handleSessionDisposed(data.sessionId)
  })

  ipcMain.handle(
    RECORDING_CHANNELS.START_REGION_SELECT,
    (_event, envelope: PreviewIpcEnvelope<StartRecordingRegionSelectRequest>) =>
      runEnvelope(RECORDING_CHANNELS.START_REGION_SELECT, envelope, (sessionId, payload) =>
        recordingController.startRegionSelect(sessionId, payload)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.CANCEL_REGION_SELECT,
    (_event, envelope: PreviewIpcEnvelope<Record<string, never>>) =>
      runEnvelope(RECORDING_CHANNELS.CANCEL_REGION_SELECT, envelope, (sessionId) =>
        recordingController.cancelRegionSelect(sessionId)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.START,
    (_event, envelope: PreviewIpcEnvelope<StartMicroRecordingRequest>) =>
      runEnvelope<StartMicroRecordingRequest, StartMicroRecordingResponse>(
        RECORDING_CHANNELS.START,
        envelope,
        (sessionId, payload) => recordingController.startRecording(sessionId, payload)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.STOP,
    (_event, envelope: PreviewIpcEnvelope<Record<string, never>>) =>
      runEnvelope<Record<string, never>, StopMicroRecordingResponse>(
        RECORDING_CHANNELS.STOP,
        envelope,
        async (sessionId) => ({
          clip: await recordingController.stopRecording(sessionId, 'manual', false)
        })
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.CANCEL,
    (_event, envelope: PreviewIpcEnvelope<Record<string, never>>) =>
      runEnvelope(RECORDING_CHANNELS.CANCEL, envelope, (sessionId) =>
        recordingController.cancelRecording(sessionId)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.GET_FRAME,
    (_event, envelope: PreviewIpcEnvelope<GetRecordingFrameRequest>) =>
      runEnvelope<GetRecordingFrameRequest, MicroRecordingFrameData>(
        RECORDING_CHANNELS.GET_FRAME,
        envelope,
        async (_sessionId, payload) =>
          recordingController.getFrame(payload.recordingId, payload.frameIndex)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.COMMIT,
    (_event, envelope: PreviewIpcEnvelope<CommitMicroRecordingRequest>) =>
      runEnvelope<CommitMicroRecordingRequest, CommitMicroRecordingResponse>(
        RECORDING_CHANNELS.COMMIT,
        envelope,
        (_sessionId, payload) => recordingController.commitRecording(payload)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.DISCARD,
    (_event, envelope: PreviewIpcEnvelope<DiscardMicroRecordingRequest>) =>
      runEnvelope(RECORDING_CHANNELS.DISCARD, envelope, (_sessionId, payload) =>
        recordingController.discardRecording(payload.recordingId)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.CLEANUP,
    (_event, envelope: PreviewIpcEnvelope<CleanupMicroRecordingRequest>) =>
      runEnvelope(RECORDING_CHANNELS.CLEANUP, envelope, (_sessionId, payload) =>
        recordingController.cleanupRecording(payload.recordingId)
      )
  )

  ipcMain.handle(
    RECORDING_CHANNELS.READ_FRAME_DATA_URI,
    (_event, envelope: PreviewIpcEnvelope<ReadRecordingFrameDataUriRequest>) =>
      runEnvelope<ReadRecordingFrameDataUriRequest, ReadRecordingFrameDataUriResponse>(
        RECORDING_CHANNELS.READ_FRAME_DATA_URI,
        envelope,
        async (_sessionId, payload) => ({
          dataUri: await recordingController.readCommittedFrameDataUri(
            payload.recordingId,
            payload.imagePath
          )
        })
      )
  )
}

export function disposeAllMicroRecordings(): void {
  controller?.disposeAll()
}
