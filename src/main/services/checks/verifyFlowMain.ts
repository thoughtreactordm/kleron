// =============================================================================
// Verify flow — production wiring (WS43-9)
// =============================================================================
// Binds the Electron-free `VerifyFlow` to the app-wide check runner, the
// card's board and chat binding, and the main window (a bounce is a follow-up
// turn the window sends, K48).
// =============================================================================

import { NOTIFICATIONS_IPC } from '../../../shared/notifications'
import type { VerifyChatEvent } from '../../../shared/checks'
import type { KanbanCard } from '../../../shared/kanban'
import { invalidateBoundTaskCache } from '../../kleron-tools/conversation'
import { getMainWindow } from '../../window/mainWindowRef'
import { getConversation } from '../ChatDatabase'
import { kanbanServiceFor, releaseCheckoutOnReview } from '../KanbanService'
import { listTaskBindings, releaseChatAssignment } from '../TaskWorktreeService'
import { broadcast } from '../windowBroadcast'
import { readChecks } from './checksFile'
import { checkoutDirOf, checkRunner } from './index'
import { IN_REVIEW_STATUS, VerifyFlow, type VerifyStartOptions } from './verifyFlow'

/** IpcEventMap 'checks:verify-chat'. */
const VERIFY_CHAT_CHANNEL = 'checks:verify-chat'

function chatOf(pmRoot: string, cardId: string): string | null {
  return listTaskBindings(pmRoot).find((b) => b.taskId === cardId)?.conversationId ?? null
}

export const verifyFlow = new VerifyFlow({
  start: (req) => checkRunner.start(req),
  board: (pmRoot) => kanbanServiceFor(pmRoot),
  verifies: (pmRoot) => {
    const state = readChecks(pmRoot)
    return state.status === 'ok' && state.checks.some((c) => c.on.includes('verify'))
  },
  chatFor: (pmRoot, cardId) => {
    const conversationId = chatOf(pmRoot, cardId)
    if (!conversationId) return null
    // The chat's own folder: its worktree, or the checkout it was started in (WS19-14).
    return { conversationId, dir: getConversation(pmRoot, conversationId)?.cwd ?? null }
  },
  chatDir: (pmRoot, conversationId) => getConversation(pmRoot, conversationId)?.cwd ?? null,
  getRun: (pmRoot, runId) => checkRunner.getRun(pmRoot, runId),
  defaultDir: checkoutDirOf,
  reachedReview: (card, pmRoot) => {
    const conversationId = chatOf(pmRoot, card.taskId)
    releaseCheckoutOnReview(card, pmRoot)
    invalidateBoundTaskCache(card.taskId, conversationId)
  },
  releaseChat: (pmRoot, cardId, conversationId) => {
    releaseChatAssignment(pmRoot, cardId, conversationId)
    invalidateBoundTaskCache(cardId, conversationId)
  },
  toChat: (event: VerifyChatEvent) => {
    // The main window owns the chats; a popout must not send the turn twice.
    const win = getMainWindow()
    if (!win || win.isDestroyed()) {
      console.warn('[verify] no window to bounce the digest into', {
        conversationId: event.conversationId,
        cardId: event.cardId
      })
      return
    }
    win.webContents.send(VERIFY_CHAT_CHANNEL, event)
  },
  notify: (title, description) =>
    broadcast(NOTIFICATIONS_IPC.toast, {
      title,
      description,
      color: 'error',
      icon: 'i-tabler-shield-exclamation'
    })
})

/**
 * V11: a card moved into In Review from another column on a project with checks
 * runs its checks in-place. Edits to a card already in In Review don't.
 * Returns `card` so write paths can chain it.
 */
export function startVerifyOnEntry(
  card: KanbanCard,
  previousStatus: string | undefined,
  pmRoot: string | null | undefined,
  opts?: VerifyStartOptions
): KanbanCard {
  if (
    pmRoot &&
    card.status === IN_REVIEW_STATUS &&
    previousStatus !== IN_REVIEW_STATUS &&
    verifyFlow.verifies(pmRoot)
  ) {
    verifyFlow.start(pmRoot, card.taskId, opts)
  }
  return card
}
