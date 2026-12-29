import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { notifyError } from '@renderer/utils/notifyError'
import { cancelRetry } from './useChatRetry'
import { endStreamSession } from './useChatSend'

export function answerSwitchBlocked(convId: string | null): string | null {
  const chatStore = useChatStore()
  if (chatStore.isReadOnlyFor(convId)) return 'This chat belongs to a closed project.'
  if (chatStore.isStreamingFor(convId)) return 'Wait for the agent to finish, or stop it.'
  // Its result would reach the agent of the other answer.
  if (
    useBackgroundTasksStore().tasksFor(convId).length ||
    chatStore.getWaitingTasksFor(convId).length
  )
    return 'Something this answer started is still running. Stop it or let it finish first.'
  return null
}

export function canSwitchAnswer(convId: string | null, by: 1 | -1): boolean {
  const answers = useChatStore().lastTurnFor(convId)?.question.answers
  if (!answers || answerSwitchBlocked(convId)) return false
  const version = answers.shown + by
  return version >= 1 && version <= answers.total
}

/**
 * Go `by` answers on from the one on screen for the last question. The agent's session ends first,
 * so the next message can only reach the one that ends with the answer shown.
 */
export async function switchAnswer(convId: string | null, by: 1 | -1): Promise<void> {
  const chatStore = useChatStore()
  if (!convId || !canSwitchAnswer(convId, by) || !chatStore.beginQueueDispatch(convId)) return
  cancelRetry(convId)
  try {
    if (await window.api.claudeStreamIsAlive(convId)) await endStreamSession(convId, 'superseded')
    chatStore.clearPersistentStream(convId)
    chatStore.clearSessionEndState(convId)
    await chatStore.showAnswer(convId, by)
  } catch (error) {
    notifyError({
      title: "Couldn't show the other answer",
      description: 'Both answers are still saved, and this chat is as it was. Try the arrow again.',
      error
    })
  } finally {
    chatStore.endQueueDispatch(convId)
  }
}
