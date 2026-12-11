<template>
  <div class="flex items-center gap-1.5 px-1">
    <UIcon
      name="i-lucide-send"
      class="size-3.5 shrink-0 text-muted"
    />
    <span class="type-supporting min-w-0 flex-1 truncate text-default">
      {{ line }}
    </span>
    <UTooltip
      v-if="state"
      :text="state.error"
      :disabled="!state.error"
    >
      <UBadge
        :label="STATUS[state.status].label"
        :color="STATUS[state.status].color"
        variant="subtle"
        size="sm"
        class="shrink-0"
      />
    </UTooltip>
    <UButton
      label="Open"
      icon="i-lucide-arrow-up-right"
      variant="ghost"
      color="neutral"
      size="xs"
      class="shrink-0"
      :loading="opening"
      @click="open"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * `space_dispatch` (WS35-25, spec-hub H35): the chat a Hub dispatch started in
 * a space, with where it stands and a way to it. The state is the chat's own,
 * read live from the chat store: a pending prompt is "needs you", a turn in
 * flight is running, then the reply to its prompt says done or failed. When the
 * thread isn't in memory (after a relaunch, or once it was evicted), main reads
 * it from the space's db, the way `kleron_space_result` does.
 */
import { computed, ref, watch } from 'vue'
import { dispatchOutcome, type DispatchStatus, type DispatchStatusSnapshot } from '@shared/spaces'
import { swallowTransient } from '@shared/errorStrategy'
import type { WidgetSpec } from '@renderer/utils/kleronToolWidget'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  spec: Extract<WidgetSpec, { kind: 'dispatch' }>
}>()

const STATUS: Record<
  DispatchStatus,
  { label: string; color: 'neutral' | 'success' | 'warning' | 'error' }
> = {
  running: { label: 'Running', color: 'neutral' },
  'needs-you': { label: 'Needs you', color: 'warning' },
  done: { label: 'Done', color: 'success' },
  failed: { label: 'Failed', color: 'error' }
}

const chat = useChatStore()
const layoutStore = useLayoutStore()
const strip = useSpacesStrip()

const line = computed(() => {
  const space = spaceName.value ?? 'a space'
  const prompt = props.spec.prompt?.trim().split('\n')[0]
  return prompt ? `Sent to ${space}: ${prompt}` : `Sent to ${space}`
})

/** The chat's state from memory, or null when its thread isn't loaded here. */
const live = computed((): { status: DispatchStatus; error?: string } | null => {
  const id = props.spec.chatId
  if (chat.getPermissionsFor(id).length > 0) return { status: 'needs-you' }
  if (!chat.isLoadedFor(id)) return null
  if (chat.isStreamingFor(id) || chat.getWaitingTasksFor(id).length > 0) {
    return { status: 'running' }
  }
  const messages = chat.getMessagesFor(id)
  const outcome = dispatchOutcome(messages)
  if (outcome) {
    return outcome.status === 'failed'
      ? { status: 'failed', error: outcome.error || undefined }
      : { status: 'done' }
  }
  // The prompt is in but its turn hasn't started yet.
  return messages.some((m) => m.role === 'user') ? { status: 'running' } : null
})

/** Main's read, refreshed each time the thread drops out of memory. */
const snapshot = ref<DispatchStatusSnapshot | null>(null)

watch(
  () => live.value === null,
  async (unloaded) => {
    if (!unloaded) return
    snapshot.value = await window.api
      .hubDispatchStatus(props.spec.chatId)
      .catch(swallowTransient(null, 'dispatch card: status'))
  },
  { immediate: true }
)

const state = computed(() => live.value ?? snapshot.value)

const spaceId = computed(
  () =>
    props.spec.spaceId ??
    chat.spaceOfConversation(props.spec.chatId) ??
    snapshot.value?.spaceId ??
    strip.registry.entries.value.find((e) => e.name === props.spec.space)?.id ??
    null
)

const spaceName = computed(
  () =>
    strip.registry.entries.value.find((e) => e.id === spaceId.value)?.name ??
    props.spec.space ??
    null
)

const opening = ref(false)

/** Switch to the space and focus the dispatched chat there. */
async function open(): Promise<void> {
  const id = spaceId.value
  if (!id) {
    notifyError({
      title: "Couldn't open the dispatched chat",
      description: `${props.spec.space ?? 'Its space'} isn't in your spaces any more. Ask the Hub chat to dispatch it again.`
    })
    return
  }
  opening.value = true
  try {
    // enterSpace reports its own failures.
    if (!(await strip.enterSpace(id))) return
    await layoutStore.openConversationPanel(props.spec.chatId, { spaceId: id })
  } catch (err) {
    notifyError({ title: "Couldn't open the dispatched chat", error: err })
  } finally {
    opening.value = false
  }
}
</script>
