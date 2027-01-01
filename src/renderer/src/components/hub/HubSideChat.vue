<template>
  <!-- Unified adjoined Spoke sidebar: Space Quick-Act, Familiar threads, Vault, and Needs-You Queue.
       Auto-hidden whenever no target is active. Docked right on Hub (with a left-edge resize handle);
       floating bottom-left inside a Space. Uses Kleron's cubic-bezier(0.22, 1, 0.36, 1) motion curve
       and honors reduce-motion. -->
  <Transition :name="mode === 'docked' ? 'sidechat-docked' : 'sidechat-floating'">
    <aside
      v-if="sideChat.isOpen.value && target"
      ref="asideRef"
      :aria-label="ariaLabel"
      data-hub-side-chat
      :data-side-chat-mode="mode"
      class="flex items-stretch"
      :class="[
        outerClass,
        (sideChat.isResizing.value || floatingResize.resizing.value) &&
          'select-none transition-none!'
      ]"
      :style="asideStyle"
      @keydown.esc="onEscape"
    >
      <!-- Left-edge sash in docked mode: conforms to Kleron's `.kleron-sash` / Dockview card sash
           (no resting line, ew-resize cursor, rounded secondary hover/active bar in the gap). -->
      <div
        v-if="mode === 'docked'"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize side chat"
        :aria-valuenow="effectiveWidth"
        :aria-valuemin="SIDECHAT_MIN_WIDTH"
        :aria-valuemax="SIDECHAT_MAX_WIDTH"
        :data-sash-active="sideChat.isResizing.value || undefined"
        tabindex="0"
        data-sidechat-resize-handle
        :class="[panelSashClass('horizontal', { mode: 'native-view' }), 'sidechat-sash me-1']"
        @pointerdown="onResizePointerDown"
        @pointermove="onResizePointerMove"
        @pointerup="onResizePointerUp"
        @pointercancel="onResizePointerUp"
        @dblclick="sideChat.resetDockedWidth()"
        @keydown="onResizeKeydown"
      />

      <!-- Card surface: fixed minWidth in docked mode prevents UTextarea autoresize from measuring
           at 0px during enter/leave transitions. -->
      <div
        class="fx-panel relative flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-default bg-default"
        :class="cardClass"
        :style="innerStyle"
      >
        <PopoverResizeHandles
          v-if="mode === 'floating'"
          horizontal-edge="right"
          label="side chat"
          @resize-start="floatingResize.startResize"
          @reset="floatingResize.resetSize()"
        />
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
          <SideChatHubVaultView
            v-else-if="target.kind === 'vault'"
            key="vault"
            :tab="target.tab"
            :item-kind="target.itemKind"
            :item-id="target.itemId"
          />
        </Transition>
      </div>
    </aside>
  </Transition>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import PopoverResizeHandles from './PopoverResizeHandles.vue'
import SideChatSpaceView from './SideChatSpaceView.vue'
import SideChatFamiliarView from './SideChatFamiliarView.vue'
import SideChatQueueView from './SideChatQueueView.vue'
import SideChatHubVaultView from './SideChatHubVaultView.vue'
import { panelSashClass } from '@renderer/components/panels/_shared/panelSash'
import {
  SIDECHAT_MAX_WIDTH,
  SIDECHAT_MIN_WIDTH,
  useHubSideChat
} from '@renderer/composables/useHubSideChat'
import { usePopoverResize } from '@renderer/composables/usePopoverResize'

const props = defineProps<{
  mode: 'docked' | 'floating'
}>()

const sideChat = useHubSideChat()
const target = sideChat.target
const asideRef = ref<HTMLElement | null>(null)

const floatingResize = usePopoverResize({
  storageKey: 'kleron:floating-sidechat-size',
  defaultSize: { width: 416, height: 544 },
  minSize: { width: SIDECHAT_MIN_WIDTH, height: 320 }
})

const OUTSIDE_IGNORE_SELECTOR = [
  '[data-reka-popper-content-wrapper]',
  '[data-reka-portal]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="menu"]',
  '[role="listbox"]',
  '[role="tooltip"]',
  '[data-familiar-tile]',
  '[data-spaces-strip-vault]',
  '[data-hub-vault-trigger]',
  '[data-mission-inspace-chip]'
].join(', ')

function onDocumentPointerDown(e: PointerEvent): void {
  if (props.mode !== 'floating' || !sideChat.isOpen.value) return
  const el = e.target
  if (!(el instanceof Node)) return
  if (asideRef.value?.contains(el)) return
  const targetEl = el instanceof Element ? el : el.parentElement
  if (targetEl?.closest(OUTSIDE_IGNORE_SELECTOR)) return
  sideChat.close()
}

let listeningOutside = false
function setOutsideListener(active: boolean): void {
  if (active === listeningOutside || typeof document === 'undefined') return
  listeningOutside = active
  if (active) document.addEventListener('pointerdown', onDocumentPointerDown)
  else document.removeEventListener('pointerdown', onDocumentPointerDown)
}

watch(
  () => props.mode === 'floating' && sideChat.isOpen.value,
  (active) => setOutsideListener(active),
  { immediate: true }
)

const viewportW = ref(typeof window !== 'undefined' ? window.innerWidth : 1440)
function onWindowResize(): void {
  viewportW.value = window.innerWidth
}
onMounted(() => window.addEventListener('resize', onWindowResize))
onBeforeUnmount(() => {
  window.removeEventListener('resize', onWindowResize)
  setOutsideListener(false)
  sideChat.isResizing.value = false
})

const effectiveWidth = computed(() => sideChat.effectiveDockedWidth(viewportW.value))

const outerClass = computed(() =>
  props.mode === 'docked'
    ? 'absolute inset-y-2 right-2 z-20 max-w-[calc(100%-1rem)] max-lg:z-30'
    : 'absolute bottom-10 left-2 z-30 max-h-[calc(100%-3.5rem)] max-w-[calc(100%-1rem)]'
)

const cardClass = computed(() =>
  props.mode === 'docked' ? 'shadow-xl max-lg:shadow-2xl' : 'shadow-2xl'
)

const asideStyle = computed(() =>
  props.mode === 'docked' ? { width: `${effectiveWidth.value + 8}px` } : floatingResize.style.value
)

const innerStyle = computed(() =>
  props.mode === 'docked' ? { minWidth: `${SIDECHAT_MIN_WIDTH}px` } : undefined
)

let dragStartX = 0
let dragStartWidth = 0
let activePointerId: number | null = null

function onResizePointerDown(e: PointerEvent): void {
  if (e.button !== 0) return
  e.preventDefault()
  dragStartX = e.clientX
  dragStartWidth = effectiveWidth.value
  activePointerId = e.pointerId
  sideChat.isResizing.value = true
  ;(e.currentTarget as HTMLElement | null)?.setPointerCapture?.(e.pointerId)
}

function onResizePointerMove(e: PointerEvent): void {
  if (!sideChat.isResizing.value || activePointerId !== e.pointerId) return
  const delta = dragStartX - e.clientX
  sideChat.setDockedWidth(dragStartWidth + delta, viewportW.value)
}

function onResizePointerUp(e: PointerEvent): void {
  if (activePointerId !== e.pointerId) return
  activePointerId = null
  sideChat.isResizing.value = false
  try {
    ;(e.currentTarget as HTMLElement | null)?.releasePointerCapture?.(e.pointerId)
  } catch {
    // Pointer may already be released on cancel/unmount.
  }
}

function onResizeKeydown(e: KeyboardEvent): void {
  const step = e.shiftKey ? 40 : 16
  if (e.key === 'ArrowLeft') {
    e.preventDefault()
    sideChat.setDockedWidth(effectiveWidth.value + step, viewportW.value)
  } else if (e.key === 'ArrowRight') {
    e.preventDefault()
    sideChat.setDockedWidth(effectiveWidth.value - step, viewportW.value)
  } else if (e.key === 'Home') {
    e.preventDefault()
    sideChat.resetDockedWidth()
  }
}

const ariaLabel = computed(() => {
  const t = target.value
  if (!t) return 'Side chat'
  if (t.kind === 'space') return 'Space quick-act'
  if (t.kind === 'familiar') return 'Familiar thread'
  if (t.kind === 'vault') return 'Hub vault'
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
  if (
    (target.value?.kind === 'queue' || target.value?.kind === 'vault') &&
    isEditableTarget(e.target)
  )
    return
  e.preventDefault()
  sideChat.close()
}
</script>

<style scoped>
/* Floating card sash: no resting seam line (the card carries its own border), and the standard
   Kleron rounded inset secondary bar illuminates on hover/drag. */
.sidechat-sash::before {
  background-color: transparent !important;
}

.sidechat-sash::after {
  background-color: transparent;
  border-radius: var(--kleron-sash-radius);
  top: var(--kleron-sash-inset);
  bottom: var(--kleron-sash-inset);
  width: var(--kleron-sash-bar);
}

.sidechat-sash:is(:hover, :active, [data-sash-active='true'])::after {
  background-color: var(--ui-secondary);
}

/* Docked on Hub: glides smoothly from the right edge over the full-viewport Hub backdrop. */
.sidechat-docked-enter-active {
  transition:
    opacity 200ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
}

.sidechat-docked-leave-active {
  transition:
    opacity 150ms ease-in,
    transform 180ms ease-in;
}

.sidechat-docked-enter-from,
.sidechat-docked-leave-to {
  opacity: 0;
  transform: translateX(24px) scale(0.985);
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
