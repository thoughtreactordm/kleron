<template>
  <!-- Unified adjoined Spoke sidebar: Space Quick-Act, Familiar threads, and the Needs-You Queue.
       Auto-hidden whenever no target is active. Docked right on Hub; floating bottom-left inside a
       Space. Uses Kleron's cubic-bezier(0.22, 1, 0.36, 1) motion curve and honors reduce-motion. -->
  <Transition :name="mode === 'docked' ? 'sidechat-docked' : 'sidechat-floating'">
    <aside
      v-if="sideChat.isOpen.value && target"
      :aria-label="ariaLabel"
      data-hub-side-chat
      :data-side-chat-mode="mode"
      class="fx-panel flex flex-col overflow-hidden rounded-xl border border-default bg-default"
      :class="containerClass"
      @keydown.esc="onEscape"
    >
      <!-- Fixed inner width in docked mode prevents text reflow and prevents UTextarea autoresize
           from measuring at 0px width during the width: 0 -> full glide transition. -->
      <div
        class="flex h-full min-h-0 flex-col"
        :class="mode === 'docked' ? 'max-lg:w-full lg:w-96 shrink-0 xl:w-[27rem]' : 'w-full'"
      >
        <Transition
          name="sidechat-swap"
          mode="out-in"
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
            key="queue"
            :current-key="target.currentKey"
            :skipped-keys="target.skippedKeys"
          />
        </Transition>
      </div>
    </aside>
  </Transition>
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

<style scoped>
/* Docked on Hub: glides width + right edge in lockstep so the center column smoothly yields room. */
.sidechat-docked-enter-active {
  transition:
    width 240ms cubic-bezier(0.22, 1, 0.36, 1),
    margin-inline-end 240ms cubic-bezier(0.22, 1, 0.36, 1),
    opacity 200ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sidechat-docked-leave-active {
  transition:
    width 180ms ease-in,
    margin-inline-end 180ms ease-in,
    opacity 150ms ease-in,
    transform 180ms ease-in;
}

.sidechat-docked-enter-from,
.sidechat-docked-leave-to {
  opacity: 0;
  transform: translateX(16px) scale(0.985);
}

@media (min-width: 64rem) {
  .sidechat-docked-enter-from,
  .sidechat-docked-leave-to {
    width: 0;
    margin-inline-end: 0;
    border-color: transparent;
  }
}

/* Floating inside a Space: rises softly from the bottom-left anchor. */
.sidechat-floating-enter-active {
  transform-origin: bottom left;
  transition:
    opacity 200ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sidechat-floating-leave-active {
  transform-origin: bottom left;
  transition:
    opacity 150ms ease-in,
    transform 170ms ease-in;
}

.sidechat-floating-enter-from,
.sidechat-floating-leave-to {
  opacity: 0;
  transform: translateY(12px) scale(0.96);
}

/* Target swap while already open. */
.sidechat-swap-enter-active,
.sidechat-swap-leave-active {
  transition:
    opacity 110ms ease-out,
    transform 110ms ease-out;
}

.sidechat-swap-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.sidechat-swap-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .sidechat-docked-enter-active,
  .sidechat-docked-leave-active,
  .sidechat-floating-enter-active,
  .sidechat-floating-leave-active,
  .sidechat-swap-enter-active,
  .sidechat-swap-leave-active {
    transition-duration: 1ms;
  }

  .sidechat-docked-enter-from,
  .sidechat-docked-leave-to,
  .sidechat-floating-enter-from,
  .sidechat-floating-leave-to,
  .sidechat-swap-enter-from,
  .sidechat-swap-leave-to {
    transform: none;
  }
}

:global(html[data-reduce-motion='true']) .sidechat-docked-enter-active,
:global(html[data-reduce-motion='true']) .sidechat-docked-leave-active,
:global(html[data-reduce-motion='true']) .sidechat-floating-enter-active,
:global(html[data-reduce-motion='true']) .sidechat-floating-leave-active,
:global(html[data-reduce-motion='true']) .sidechat-swap-enter-active,
:global(html[data-reduce-motion='true']) .sidechat-swap-leave-active {
  transition-duration: 1ms;
}

:global(html[data-reduce-motion='true']) .sidechat-docked-enter-from,
:global(html[data-reduce-motion='true']) .sidechat-docked-leave-to,
:global(html[data-reduce-motion='true']) .sidechat-floating-enter-from,
:global(html[data-reduce-motion='true']) .sidechat-floating-leave-to,
:global(html[data-reduce-motion='true']) .sidechat-swap-enter-from,
:global(html[data-reduce-motion='true']) .sidechat-swap-leave-to {
  transform: none;
}
</style>
