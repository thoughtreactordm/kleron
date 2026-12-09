import { ref, toValue, watch, type MaybeRefOrGetter, type Ref } from 'vue'
import { describeLiveToolActivity, type LiveToolActivity } from '@shared/familiar/liveActivity'
import { STREAM_TERMINAL_PREFIX, type StreamEvent } from '@shared/streamEvents'
import { useIpcListener } from './useIpcListener'

/**
 * Tracks a deterministic, first-person live one-liner for a Familiar's
 * currently running job chat by listening to live `parser:event` tool calls.
 * Clears automatically when the job finishes or is no longer active.
 */
export function useFamiliarLiveActivity(
  chatId: MaybeRefOrGetter<string | undefined>,
  active: MaybeRefOrGetter<boolean>
): Ref<LiveToolActivity | null> {
  const activity = ref<LiveToolActivity | null>(null)

  watch(
    [() => toValue(chatId), () => toValue(active)],
    ([id, isActive]) => {
      if (!id || !isActive) activity.value = null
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
