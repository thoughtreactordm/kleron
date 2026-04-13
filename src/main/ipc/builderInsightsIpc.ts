// =============================================================================
// Phase X — Builder Mode — Insights IPC handlers (WS-E)
// =============================================================================
// Registers the `builder:insights:*` channels that control the InsightsBridge
// lifecycle (enable/disable CDP domains) from the renderer.
//
// Push events (builder:insights:event, builder:insights:event:update) are
// emitted directly by InsightsBridge — they don't need handler registration
// here because they flow main → renderer only.
//
//   builder:insights:enable   — request → void
//   builder:insights:disable  — request → void
//
// Reference: WS-E — Insights Strip §Architecture (InsightsBridge).
// =============================================================================

import { ipcMain } from 'electron'
import { INSIGHTS_CHANNELS } from '@shared/builder/insights'
import {
  type BuilderIpcEnvelope,
  type BuilderIpcResult,
  type EmptyPayload
} from '@shared/builder/types'
import { getInsightsBridge } from '../builder/InsightsBridge'
import { toBuilderError } from '../builder/cdp-wrappers'

// -----------------------------------------------------------------------------
// Envelope helper (same pattern as builderInspectorIpc)
// -----------------------------------------------------------------------------

async function runEnvelope<TReq, TRes>(
  channel: string,
  envelope: BuilderIpcEnvelope<TReq>,
  handler: (sessionId: string, payload: TReq) => Promise<TRes>
): Promise<BuilderIpcResult<TRes>> {
  try {
    const value = await handler(envelope.sessionId, envelope.payload)
    return { correlationId: envelope.correlationId, ok: true, value }
  } catch (e) {
    console.error(
      `[builderInsightsIpc] ${channel} failed (session=${envelope.sessionId}, correlationId=${envelope.correlationId}):`,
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

// -----------------------------------------------------------------------------
// Registration
// -----------------------------------------------------------------------------

let registered = false

export function registerBuilderInsightsHandlers(): void {
  if (registered) return
  registered = true

  ipcMain.handle(INSIGHTS_CHANNELS.ENABLE, (_event, envelope: BuilderIpcEnvelope<EmptyPayload>) =>
    runEnvelope<EmptyPayload, void>(INSIGHTS_CHANNELS.ENABLE, envelope, async (sessionId) => {
      const bridge = getInsightsBridge()
      await bridge.enable(sessionId)
    })
  )

  ipcMain.handle(INSIGHTS_CHANNELS.DISABLE, (_event, envelope: BuilderIpcEnvelope<EmptyPayload>) =>
    runEnvelope<EmptyPayload, void>(INSIGHTS_CHANNELS.DISABLE, envelope, async (sessionId) => {
      const bridge = getInsightsBridge()
      await bridge.disable(sessionId)
    })
  )
}
