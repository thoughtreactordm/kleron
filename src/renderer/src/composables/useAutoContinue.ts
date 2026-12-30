import { shallowReactive } from 'vue'
import {
  AUTO_CONTINUE_WAIT_MS,
  autoContinueRefusalText,
  autoContinuesInARow,
  refusesAutoContinue,
  refusesCutOff,
  type AutoContinueFacts,
  type AutoContinueRefusal,
  type CutOff
} from '@shared/autoContinue'
import { samePlace } from '@shared/chatPlacement'
import { cutOffText } from '@shared/turnCutOff'
import { errorMessage } from '@shared/errorStrategy'
import { diagEvent } from '@renderer/diagnostics/install'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChatStore } from '@renderer/stores/chat'
import { useSettingsStore } from '@renderer/stores/settings'
import { onAppEvent } from '@renderer/utils/appEvents'
import { notifyError } from '@renderer/utils/notifyError'
import { resumeSessionFor, usesStreamSession } from './useAgentConfig'
import { useChatSend } from './useChatSend'
import { useKickoff } from './useKickoff'

interface Wait {
  markerId: string
  sendsAt: number
  cancel: () => void
}

/** Chats about to be continued. In memory only: after a reload nothing is sent. */
const waits = shallowReactive(new Map<string, Wait>())

export function autoContinueWait(convId: string | null, markerId: string): Wait | undefined {
  const wait = convId ? waits.get(convId) : undefined
  return wait?.markerId === markerId ? wait : undefined
}

export function switchAutoContinue(convId: string | null, on: boolean): void {
  useChatStore().setAutoContinueFor(convId, on)
  if (!on && convId) waits.get(convId)?.cancel()
}

export function useAutoContinueToggle(): () => void {
  const chat = useChatStore()
  const toast = useToast()
  return () => {
    const convId = chat.currentConversationId
    const on = !chat.autoContinueFor(convId)
    switchAutoContinue(convId, on)
    toast.add({
      title: on
        ? 'This chat continues if it is cut off'
        : 'This chat waits for you if it is cut off',
      icon: 'i-tabler-repeat'
    })
  }
}

export function useAutoContinue(): () => void {
  const chat = useChatStore()
  const settings = useSettingsStore()
  const tasks = useBackgroundTasksStore()
  const { continueTurn } = useChatSend()
  const { knownPlacement } = useKickoff()

  function factsNow(convId: string, markerId: string, cutOff: CutOff): AutoContinueFacts {
    const agent = chat.agentConfigFor(convId)
    const last = chat.placementFor(convId)
    const next = knownPlacement(convId, chat.fafoFor(convId))
    return {
      cutOff,
      on: chat.autoContinueFor(convId),
      waiting: chat.cutOffFor(convId)?.id === markerId,
      readOnly: chat.isReadOnlyFor(convId),
      queued: chat.getQueueFor(convId).length,
      attempts: autoContinuesInARow(chat.getMessagesFor(convId), chat.hasMoreOlderFor(convId)),
      canResume:
        !!agent?.supportsResume &&
        usesStreamSession(agent, settings) &&
        !!resumeSessionFor(chat.getChatSessionFor(convId), agent),
      folderExists: undefined,
      sameFolder: last && next ? samePlace(last, next) : undefined
    }
  }

  /** Every condition, read again. The folder is the only one that has to be asked for. */
  async function refusal(
    convId: string,
    markerId: string,
    cutOff: CutOff
  ): Promise<AutoContinueRefusal | null> {
    const cwd = chat.placementFor(convId)?.cwd
    const folderExists = cwd ? (await window.api.fsExists(cwd)).exists : undefined
    return refusesAutoContinue({ ...factsNow(convId, markerId, cutOff), folderExists })
  }

  function wait(convId: string, markerId: string): Promise<'time' | 'cancelled'> {
    const draft = chat.draftFor(convId)
    return new Promise((resolve) => {
      const settle = (how: 'time' | 'cancelled'): void => {
        clearTimeout(timer)
        if (waits.get(convId)?.markerId === markerId) waits.delete(convId)
        // Someone is typing here.
        resolve(chat.draftFor(convId) === draft ? how : 'cancelled')
      }
      const timer = setTimeout(() => settle('time'), AUTO_CONTINUE_WAIT_MS)
      waits.set(convId, {
        markerId,
        sendsAt: Date.now() + AUTO_CONTINUE_WAIT_MS,
        cancel: () => settle('cancelled')
      })
    })
  }

  async function attempt(
    convId: string,
    markerId: string,
    cutOff: CutOff
  ): Promise<AutoContinueRefusal | null> {
    if (!chat.autoContinueFor(convId)) return 'off'
    const ended = refusesCutOff(cutOff)
    if (ended) return ended
    if (chat.getQueueFor(convId).length > 0) return 'message-waiting'
    if ((await wait(convId, markerId)) === 'cancelled') return 'cancelled'

    const refused = await refusal(convId, markerId, cutOff)
    if (refused) return refused
    const before = autoContinuesInARow(chat.getMessagesFor(convId), chat.hasMoreOlderFor(convId))
    const sent = await continueTurn(convId, cutOff.reason, {
      attempt: (before ?? 0) + 1,
      // Asked once more with the chat claimed, where no other panel can send.
      onlyIf: () =>
        refusesAutoContinue({ ...factsNow(convId, markerId, cutOff), folderExists: true }) === null
    })
    return sent ? null : 'moved-on'
  }

  function markRefused(convId: string, markerId: string, why: AutoContinueRefusal): void {
    if (!autoContinueRefusalText(why)) return
    const marker = chat.getMessagesFor(convId).find((m) => m.id === markerId)
    if (!marker?.parts) return
    marker.parts = marker.parts.map((p) => (p.type === 'cut-off' ? { ...p, notContinued: why } : p))
    chat
      .persistMessageUpdate(convId, marker)
      .catch(chat.reportPersistFailure('why a turn was not continued'))
  }

  async function onCutOff(convId: string, markerId: string, cutOff: CutOff): Promise<void> {
    const wanted = chat.autoContinueFor(convId)
    const mayContinue = !refusesCutOff(cutOff)
    const delegates = tasks.delegateCounts(convId)
    const refused = await attempt(convId, markerId, cutOff)
    diagEvent('chat:auto-continue', refused ? 'left a cut-off turn' : 'continued a cut-off turn', {
      conversationId: convId,
      outcome: refused ? 'refused' : 'continued',
      why: refused ?? cutOff.reason,
      reason: cutOff.reason,
      attempts: autoContinuesInARow(chat.getMessagesFor(convId), chat.hasMoreOlderFor(convId)),
      delegates
    })
    if (!wanted) return
    if (!refused) chat.notifyChatEvent(convId, { type: 'turnContinued' })
    else {
      markRefused(convId, markerId, refused)
      // The store kept its own notification back for this.
      if (mayContinue && refused !== 'cancelled') {
        chat.notifyChatEvent(convId, { type: 'turnError', message: cutOffText(cutOff.reason) })
      }
    }
  }

  return onAppEvent('chat:turn-cut-off', ({ convId, markerId, cutOff }) => {
    waits.get(convId)?.cancel()
    onCutOff(convId, markerId, cutOff).catch((error: unknown) =>
      notifyError({
        title: "Couldn't continue the turn that was cut off",
        description: `${errorMessage(error)} Open the chat and press Continue.`,
        error
      })
    )
  })
}
