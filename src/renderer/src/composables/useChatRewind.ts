import { computed, type ComputedRef } from 'vue'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import { stopMarkerKind } from '@renderer/utils/conversationHistory'
import { endStreamSession } from './useChatSend'

export interface RewindLoss {
  messages: number
  delegates: number
  queued: number
  /** Images and pinned cards on the chosen message, which don't come back with its text. */
  attachments: number
  /** Earlier answers to the questions that go, which a retry had put away. */
  answers: number
}

export interface ChatRewind {
  offered: (conversationId: ComputedRef<string | null>) => ComputedRef<boolean>
  rewindTo: (convId: string, messageId: string) => Promise<void>
  rewindToLast: (convId: string | null) => Promise<void>
}

export function useChatRewind(): ChatRewind {
  const chat = useChatStore()
  const settings = useSettingsStore()
  const tasks = useBackgroundTasksStore()
  const toast = useToast()

  /** Familiars and their jobs keep track of their own threads. */
  function offered(conversationId: ComputedRef<string | null>): ComputedRef<boolean> {
    return computed(() => {
      const id = conversationId.value
      const kind = chat.summaryOf(id)?.origin?.kind
      return (
        settings.get('chat.showRewindAction') &&
        !!id &&
        !chat.isReadOnlyFor(id) &&
        kind !== 'squad' &&
        kind !== 'squad-job'
      )
    })
  }

  function busy(convId: string): boolean {
    if (!chat.isStreamingFor(convId) && !chat.getWaitingTasksFor(convId).length) return false
    notifyError({
      title: 'The agent is still working',
      description: 'Stop it first, then rewind.'
    })
    return true
  }

  function lossOf(convId: string, messageId: string): RewindLoss | null {
    const gone = chat.messagesFrom(convId, messageId)
    if (!gone.length) return null
    const { running, queued } = tasks.delegateCounts(convId)
    const policy = settings.get('agents.delegator.onStop')
    return {
      messages: gone.filter((m) => m.role !== 'system' && !stopMarkerKind(m)).length,
      delegates: policy === 'keep' ? 0 : policy === 'cancel-queued' ? queued : running + queued,
      queued: chat.getQueueFor(convId).length,
      attachments:
        gone
          .find((m) => m.id === messageId)
          ?.parts?.filter((p) => ['image', 'kanban-card', 'context-card'].includes(p.type))
          .length ?? 0,
      answers: gone.reduce((n, m) => n + (m.answers ? m.answers.total - 1 : 0), 0)
    }
  }

  async function confirm(loss: RewindLoss): Promise<boolean> {
    const { default: ConfirmRewindModal } =
      await import('@renderer/components/chat/ConfirmRewindModal.vue')
    const answer: unknown = await useOverlay()
      .create(ConfirmRewindModal, { destroyOnClose: true, props: { loss } })
      .open()
    return answer === true
  }

  async function rewindTo(convId: string, messageId: string): Promise<void> {
    if (busy(convId)) return
    const loss = lossOf(convId, messageId)
    if (!loss || !(await confirm(loss))) return
    // A turn may have started, or a queued message gone out, behind the question.
    if (busy(convId) || !chat.beginQueueDispatch(convId)) return
    try {
      if (await window.api.claudeStreamIsAlive(convId)) await endStreamSession(convId, 'rewound')
      else await window.api.claudeStreamEnd(convId, 'rewound')
      chat.clearPersistentStream(convId)
      // They were typed for what is about to go.
      if (loss.queued > 0) chat.setQueuePaused(convId, true)
      const count = await chat.removeFrom(convId, messageId)
      toast.add({
        title: count === 1 ? 'Rewound, 1 message removed' : `Rewound, ${count} messages removed`,
        icon: 'i-tabler-arrow-back-up'
      })
    } catch (error) {
      notifyError({
        title: "Couldn't rewind the chat",
        description: 'Nothing was removed. Try again.',
        error
      })
    } finally {
      chat.endQueueDispatch(convId)
    }
  }

  async function rewindToLast(convId: string | null): Promise<void> {
    const last = chat.lastTurnFor(convId)?.question
    if (convId && last) return rewindTo(convId, last.id)
    toast.add({ title: 'Nothing to rewind to in this chat', icon: 'i-tabler-info-circle' })
  }

  return { offered, rewindTo, rewindToLast }
}
