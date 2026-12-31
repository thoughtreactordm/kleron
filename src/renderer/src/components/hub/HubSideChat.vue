<template>
  <!-- Unified adjoined Spoke sidebar: Space Quick-Act, Familiar threads, and the Needs-You Queue.
       Auto-hidden whenever no target is active. Docked right on Hub; floating bottom-left inside a
       Space. -->
  <aside
    v-if="sideChat.isOpen.value && target"
    :aria-label="ariaLabel"
    data-hub-side-chat
    :data-side-chat-mode="mode"
    class="fx-panel flex flex-col overflow-hidden rounded-xl border border-default bg-default"
    :class="containerClass"
    @keydown.esc="onEscape"
  >
    <SideChatSpaceView
      v-if="target.kind === 'space'"
      :key="`space:${target.spaceId}`"
      :space-id="target.spaceId"
      :conversation-id="target.conversationId"
    />
    <SideChatFamiliarView
      v-else-if="target.kind === 'familiar'"
      :key="`familiar:${target.familiarId}`"
      :familiar-id="target.familiarId"
      :thread-id="target.threadId"
    />
    <SideChatQueueView
      v-else-if="target.kind === 'queue'"
      :current-key="target.currentKey"
      :skipped-keys="target.skippedKeys"
    />
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import SideChatSpaceView from './SideChatSpaceView.vue'
import SideChatFamiliarView from './SideChatFamiliarView.vue'
import SideChatQueueView from './SideChatQueueView.vue'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'

const props = defineProps<{
  mode: 'docked' | 'floating'
}>()

const sideChat = useHubSideChat()
const target = sideChat.target

const containerClass = computed(() =>
  props.mode === 'docked'
    ? 'w-96 xl:w-[27rem] shrink-0 max-lg:absolute max-lg:inset-y-2 max-lg:right-2 max-lg:z-30 max-lg:max-w-[calc(100%-1rem)] max-lg:shadow-2xl lg:my-2 lg:me-2'
    : 'absolute bottom-10 left-2 z-30 h-[min(32rem,calc(100%-3.5rem))] w-96 max-w-[calc(100%-1rem)] shadow-2xl'
)

const ariaLabel = computed(() => {
  const t = target.value
  if (!t) return 'Side chat'
  if (t.kind === 'space') return 'Space quick-act'
  if (t.kind === 'familiar') return 'Familiar thread'
  return 'Needs you queue'
})

function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return !!el.closest('[contenteditable="true"], [contenteditable=""]')
}

function onEscape(e: KeyboardEvent): void {
  if (e.defaultPrevented) return
  if (target.value?.kind === 'queue' && isEditableTarget(e.target)) return
  e.preventDefault()
  sideChat.close()
}
</script>
