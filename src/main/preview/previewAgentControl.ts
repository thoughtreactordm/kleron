// The agent's preview-control state as the user sees it: the "agent is driving" indicator and the
// user's revoke. Lives here, not in kleron-tools, so the preview IPC can reach it without importing
// the agent tool graph.

import type { PreviewSession } from '../../shared/preview/preview'
import { broadcast } from '../services/windowBroadcast'
import { getPreviewSessionManager } from './PreviewSessionManager'
import { getPreviewTargetRoot } from './previewTarget'
import { pickTargetSession } from './previewAgentState'
import {
  grantedTiers,
  hasAnyPreviewGrant,
  onPreviewGrantExpired,
  revokePreviewGrant
} from './previewGrants'

/**
 * The one session every preview tool targets: the target root's, preferring ready > starting >
 * sleeping. See pickTargetSession.
 */
export function targetPreviewSession(): PreviewSession | null {
  return pickTargetSession(getPreviewSessionManager().list(), getPreviewTargetRoot())
}

/** Notify the renderer that a conversation's preview-control grant changed (drives the "agent is driving" indicator). */
export function broadcastPreviewControl(conversationId: string): void {
  broadcast('preview:agent-control', {
    conversationId,
    active: hasAnyPreviewGrant(conversationId),
    tiers: grantedTiers(conversationId)
  })
}

onPreviewGrantExpired(broadcastPreviewControl)

/** User-initiated revoke from the preview indicator — drops all tiers and re-shows the honest state. */
export function revokeAgentPreviewControl(conversationId: string): void {
  revokePreviewGrant(conversationId)
  broadcast('preview:agent-control', { conversationId, active: false, tiers: [] })
  // Taking control back also gives the user their full-size page back.
  const session = targetPreviewSession()
  const manager = getPreviewSessionManager()
  if (session && manager.getViewportOverride(session.id)) {
    void manager.setViewportOverride(session.id, null).catch(() => {
      // the preview session may already be gone; restoring the viewport is advisory
    })
  }
}
