// Registers the `preview:insights:*` enable and disable channels that control the InsightsBridge's
// CDP domains. Push events (`preview:insights:event`, `preview:insights:event:update`) come
// straight from InsightsBridge, so they need no handler here.

import { ipcMain } from 'electron'
import {
  INSIGHTS_CHANNELS,
  type A11yAuditResult,
  type A11yHighlightRequest
} from '@shared/preview/insights'
import {
  type PreviewIpcEnvelope,
  type PreviewIpcResult,
  type EmptyPayload
} from '@shared/preview/types'
import { getInsightsBridge } from '../preview/InsightsBridge'
import { highlightA11yTarget, runA11yAudit } from '../preview/a11yAudit'
import { toPreviewError } from '../preview/cdp-wrappers'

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
      `[previewInsightsIpc] ${channel} failed (session=${envelope.sessionId}, correlationId=${envelope.correlationId}):`,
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

export function registerPreviewInsightsHandlers(): void {
  if (registered) return
  registered = true

  ipcMain.handle(INSIGHTS_CHANNELS.ENABLE, (_event, envelope: PreviewIpcEnvelope<EmptyPayload>) =>
    runEnvelope<EmptyPayload, void>(INSIGHTS_CHANNELS.ENABLE, envelope, async (sessionId) => {
      const bridge = getInsightsBridge()
      await bridge.enable(sessionId)
    })
  )

  ipcMain.handle(INSIGHTS_CHANNELS.DISABLE, (_event, envelope: PreviewIpcEnvelope<EmptyPayload>) =>
    runEnvelope<EmptyPayload, void>(INSIGHTS_CHANNELS.DISABLE, envelope, async (sessionId) => {
      const bridge = getInsightsBridge()
      await bridge.disable(sessionId)
    })
  )

  ipcMain.handle(
    INSIGHTS_CHANNELS.RUN_A11Y_AUDIT,
    (_event, envelope: PreviewIpcEnvelope<EmptyPayload>) =>
      runEnvelope<EmptyPayload, A11yAuditResult>(
        INSIGHTS_CHANNELS.RUN_A11Y_AUDIT,
        envelope,
        async (sessionId) => runA11yAudit(sessionId)
      )
  )

  ipcMain.handle(
    INSIGHTS_CHANNELS.HIGHLIGHT_A11Y_TARGET,
    (_event, envelope: PreviewIpcEnvelope<A11yHighlightRequest>) =>
      runEnvelope<A11yHighlightRequest, void>(
        INSIGHTS_CHANNELS.HIGHLIGHT_A11Y_TARGET,
        envelope,
        async (sessionId, req) => highlightA11yTarget(sessionId, req)
      )
  )
}
