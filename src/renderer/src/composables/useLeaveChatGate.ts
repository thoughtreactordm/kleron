// =============================================================================
// Leave-chat gate (WS24-13)
// =============================================================================
// An agent's changes accumulate in the chat's worktree across turns. The user
// can't clear, close or switch away from a chat with unapplied changes, or quit,
// without choosing Apply, Discard or Keep for later. Every turn is NOT gated
// (user decision, 2026-09-23).
//
// One prompt at a time. The modal (LeaveChatModal.vue, mounted once in App.vue)
// renders `gateState`, and `confirmLeaveChat` awaits the user's choice.
// =============================================================================

import { reactive } from 'vue'
import { useWorktreesStore } from '@renderer/stores/worktrees'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import { notifyWorktreeKept } from '@renderer/utils/notifyWorktreeKept'
import type { WorktreeFileChange, WorktreeKept } from '@shared/worktree'

export type LeaveChoice = 'apply' | 'discard' | 'keep' | 'cancel'

interface GateState {
  open: boolean
  conversationId: string | null
  title: string
  files: WorktreeFileChange[]
  busy: boolean
  resolve: ((choice: LeaveChoice) => void) | null
}

export const gateState = reactive<GateState>({
  open: false,
  conversationId: null,
  title: '',
  files: [],
  busy: false,
  resolve: null
})

/** Settle the open prompt. The modal calls this; dismissing it counts as cancel. */
export function answerLeaveGate(choice: LeaveChoice): void {
  const resolve = gateState.resolve
  gateState.resolve = null
  resolve?.(choice)
}

function ask(conversationId: string, files: WorktreeFileChange[]): Promise<LeaveChoice> {
  const title = useChatStore().summaryOf(conversationId)?.title ?? ''
  return new Promise((resolve) => {
    Object.assign(gateState, { open: true, conversationId, title, files, busy: false, resolve })
  })
}

function close(): void {
  Object.assign(gateState, {
    open: false,
    conversationId: null,
    files: [],
    busy: false,
    resolve: null
  })
}

/**
 * Resolve to whether the user may leave `conversationId`. True right away when
 * its worktree has no unapplied changes. Otherwise `onPrompt` fires and the
 * user picks:
 * - Apply: stage the changes in the checkout. A conflict keeps them in chat.
 * - Discard: drop them.
 * - Keep for later: leave the worktree bound; the chat's card comes back on reopen.
 * - Cancel: stay.
 */
export async function confirmLeaveChat(
  conversationId: string | null,
  options: { onPrompt?: () => void } = {}
): Promise<boolean> {
  if (!conversationId) return true
  const worktrees = useWorktreesStore()
  // Most chats have no worktree at all; skip the card-binding lookup for them.
  if (worktrees.byConversationId(conversationId).length === 0) return true
  if (!worktrees.forConversation(conversationId)) return true
  // A prompt is already up (a second leave raced it): the second waits it out.
  if (gateState.open) return false

  const files = await worktrees.refreshConversationChanges(conversationId)
  if (files.length === 0) return true

  // From here the answer waits on the user, not on Kleron.
  options.onPrompt?.()
  const choice = await ask(conversationId, files)
  if (choice === 'keep') {
    close()
    return true
  }
  if (choice === 'cancel') {
    close()
    return false
  }

  gateState.busy = true
  try {
    if (choice === 'discard') {
      await worktrees.discardForConversation(conversationId)
      close()
      return true
    }
    const result = await worktrees.applyForConversation(conversationId)
    close()
    if (!result.ok) {
      notifyError({
        title:
          result.reason === 'conflict'
            ? "Couldn't apply: changes conflict"
            : "Couldn't apply: uncommitted changes in the way",
        description: `${result.error} Files: ${result.files.join(', ')}. The changes are still in the chat.`
      })
      return false
    }
    notifyStaged(result.kept)
    // Work that arrived while applying has not been answered for yet.
    return result.kept?.reason !== 'new-changes'
  } catch (err) {
    close()
    notifyError({
      title: choice === 'apply' ? "Couldn't apply changes" : "Couldn't discard changes",
      error: err
    })
    return false
  }
}

/** The one success message for an Apply, shared with the Changes card. */
export function notifyStaged(kept?: WorktreeKept): void {
  if (kept) {
    notifyWorktreeKept(
      'Changes staged, but the worktree was kept',
      kept,
      'Commit the staged changes, then apply again to bring them over.'
    )
    return
  }
  useToast().add({
    title: 'Changes staged — review and commit',
    description: 'They are in your checkout, staged and not committed.',
    color: 'success',
    icon: 'i-tabler-check'
  })
}

/**
 * Walk every chat with unapplied changes through the gate, one prompt each.
 * False as soon as the user cancels one. Used before the app quits; `onPrompt`
 * fires before each prompt that will wait on the user.
 */
export async function confirmLeaveAllChats(
  options: { onPrompt?: () => void } = {}
): Promise<boolean> {
  const worktrees = useWorktreesStore()
  await worktrees.refreshAllConversationChanges()
  const pending = worktrees.worktrees
    .map((w) => w.conversationId)
    .filter((id): id is string => !!id && worktrees.changesForConversation(id).length > 0)
  for (const convId of new Set(pending)) {
    if (!(await confirmLeaveChat(convId, options))) return false
  }
  return true
}
