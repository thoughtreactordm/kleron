import { ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import { describeLiveToolActivity, type LiveToolActivity } from '@shared/familiar/liveActivity'
import { STREAM_TERMINAL_PREFIX, type StreamEvent } from '@shared/streamEvents'
import { useChatStore } from '@renderer/stores/chat'
import type { ChatMessage } from '@renderer/types'
import { useIpcListener } from './useIpcListener'

/**
 * Extract the latest user-facing tool activity from already-hydrated messages
 * of a running job chat so opening a Familiar's thread mid-job immediately
 * shows what it is working on without waiting for the next `parser:event`.
 */
export function seedActivityFromMessages(
  messages: readonly ChatMessage[]
): LiveToolActivity | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const parts = messages[i].parts
    if (!parts?.length) continue
    for (let j = parts.length - 1; j >= 0; j--) {
      const part = parts[j]
      if (part.type !== 'tool-use') continue
      const toolInput = part.filePath
        ? { file_path: part.filePath, ...(part.toolInput ?? {}) }
        : part.toolInput
      const activity = describeLiveToolActivity({
        type: 'agent:tool-use',
        toolName: part.toolName,
        toolInput
      })
      if (activity) return activity
    }
  }
  return null
}

/**
 * Tracks a deterministic, first-person live one-liner for a Familiar's
 * currently running job chat. Seeds from already-hydrated `tool-use` parts in
 * `chatStore` on activation, updates in real time from `parser:event`, and
 * clears automatically when the job finishes or is no longer active.
 */
export function useFamiliarLiveActivity(
  chatId: MaybeRefOrGetter<string | undefined>,
  active: MaybeRefOrGetter<boolean>
): Ref<LiveToolActivity | null> {
  const chat = useChatStore()
  const activity = ref<LiveToolActivity | null>(null)

  watch(
    [() => toValue(chatId), () => toValue(active)],
    ([id, isActive]) => {
      activity.value = id && isActive ? seedActivityFromMessages(chat.getMessagesFor(id)) : null
    },
    { immediate: true }
  )

  useIpcListener(window.api.onParserEvent, (event: StreamEvent) => {
    const id = toValue(chatId)
    if (!id || !toValue(active)) return
    if (event.agentId !== id && event.agentId !== `${STREAM_TERMINAL_PREFIX}${id}`) return

    if (
      event.type === 'agent:complete' ||
      event.type === 'agent:error' ||
      event.type === 'turn:end'
    ) {
      activity.value = null
      return
    }

    const next = describeLiveToolActivity(event)
    if (next) activity.value = next
  })

  return activity
}
