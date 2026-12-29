<template>
  <div
    v-if="messages.length"
    class="fx-card mb-2 rounded-lg border border-default bg-elevated/40"
  >
    <div class="flex w-full items-center gap-2 px-3 py-2">
      <button
        type="button"
        class="flex min-w-0 flex-1 items-center gap-2 text-left"
        @click="collapsed = !collapsed"
      >
        <UIcon
          :name="held ? 'i-tabler-player-pause' : 'i-tabler-playlist-add'"
          class="size-4 shrink-0"
          :class="held ? 'text-warning' : 'text-primary'"
        />
        <span class="type-item-title text-highlighted">{{ headline }}</span>
        <span class="truncate text-xs text-muted">{{ subhead }}</span>
        <UIcon
          name="i-tabler-chevron-down"
          class="ml-auto size-4 shrink-0 text-muted transition-transform"
          :class="collapsed ? '-rotate-90' : ''"
        />
      </button>
      <UButton
        v-if="held"
        icon="i-tabler-player-play"
        color="primary"
        variant="soft"
        size="xs"
        :label="RESUME_LABELS[hold]"
        @click="emit('resume')"
      />
      <UTooltip text="Discard all queued messages">
        <UButton
          icon="i-tabler-trash"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Clear queue"
          @click="emit('clear')"
        />
      </UTooltip>
    </div>

    <ul
      v-show="!collapsed"
      class="flex flex-col gap-1 px-3 pb-2.5"
    >
      <li
        v-for="(msg, i) in messages"
        :key="msg.id"
        class="flex items-center gap-2 text-sm"
      >
        <span class="w-4 shrink-0 text-right text-xs tabular-nums text-dimmed">{{ i + 1 }}</span>
        <span class="min-w-0 flex-1 truncate text-default">{{
          msg.displayContent || msg.text
        }}</span>
        <UTooltip :text="pushLabel">
          <UButton
            icon="i-tabler-corner-right-up"
            color="primary"
            variant="ghost"
            size="xs"
            :aria-label="pushLabel"
            @click="emit('push', msg.id)"
          />
        </UTooltip>
        <UTooltip text="Remove from queue">
          <UButton
            icon="i-tabler-x"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Remove from queue"
            @click="emit('remove', msg.id)"
          />
        </UTooltip>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { QueuedChatMessage } from '@renderer/stores/chat'

const props = defineProps<{
  messages: QueuedChatMessage[]
  /**
   * Why the queue isn't draining on its own: `stopped` after a manual Stop,
   * `manual` when auto-send is switched off in settings, `parked` while the
   * agent waits on background work, `none` when it will drain by itself.
   */
  hold: 'none' | 'stopped' | 'manual' | 'parked'
  /** A turn is in flight, so pushing means interrupting it. */
  streaming: boolean
}>()

const emit = defineEmits<{
  push: [id: string]
  remove: [id: string]
  resume: []
  clear: []
}>()

const RESUME_LABELS = {
  none: '',
  stopped: 'Resume',
  manual: 'Send next',
  parked: 'Send now'
} as const

const collapsed = ref(false)

const headline = computed(() =>
  props.messages.length === 1 ? '1 message queued' : `${props.messages.length} messages queued`
)

const held = computed(() => props.hold !== 'none')

const subhead = computed(() => {
  if (props.hold === 'stopped') return 'paused — you stopped the turn'
  if (props.hold === 'manual') return 'auto-send is off — send these by hand'
  if (props.hold === 'parked') return 'waits for the background work to finish'
  return props.streaming ? 'sends when this turn finishes' : 'sending...'
})

/** Pushing mid-turn interrupts; with no turn running it just jumps the queue. */
const pushLabel = computed(() =>
  props.streaming ? 'Push — interrupt the turn with this message' : 'Send this one next'
)
</script>
