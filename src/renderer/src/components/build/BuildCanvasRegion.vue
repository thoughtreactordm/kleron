<template>
  <!--
    The positioned div the WebContentsView tracks. Whenever its bounds change
    (window resize, sidebar toggle, terminal panel drag, route mount/unmount,
    devtools open) we measure and push the new rect to main via the
    builder:preview:setBounds channel. The slot still renders the fallback
    UI (empty state, unsupported state) when no session is mounted — the
    embedded view sits *over* the slot only when a session is active.
  -->
  <div
    ref="canvasEl"
    class="relative flex flex-1 flex-col overflow-hidden bg-default"
    data-build-canvas
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, computed, nextTick } from 'vue'
import { storeToRefs } from 'pinia'
import { useAppStore } from '@renderer/stores/app'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import { useOverlayObserver } from '@renderer/composables/useOverlayObserver'

const canvasEl = ref<HTMLDivElement | null>(null)

const appStore = useAppStore()
const previewStore = usePreviewSessionsStore()
const { sessions } = storeToRefs(previewStore)
const { overlayActive } = useOverlayObserver()

/**
 * The session whose view should be visible in this canvas — the one whose
 * `projectRoot` matches the currently-open project. When the user has no
 * preview running for the active project, `activeSessionId` is null and the
 * canvas falls back to whatever the slot renders.
 */
const activeSessionId = computed(() => {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return null
  const session = sessions.value.find(
    (s) => s.projectRoot === projectPath && (s.status === 'ready' || s.status === 'starting')
  )
  return session?.id ?? null
})

/**
 * Measure the canvas div and push its bounds to the manager. Called from
 * the ResizeObserver, on window resize, and when the active session id
 * changes (e.g. user just clicked Run, view needs to snap to current size).
 */
function pushBounds(): void {
  const el = canvasEl.value
  const sessionId = activeSessionId.value
  if (!el || !sessionId) return
  const rect = el.getBoundingClientRect()
  window.api.builderPreviewSetBounds(sessionId, {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height
  })
}

let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  resizeObserver = new ResizeObserver(() => pushBounds())
  if (canvasEl.value) resizeObserver.observe(canvasEl.value)
  window.addEventListener('resize', pushBounds)
  // Initial paint — wait one tick so layout has settled.
  nextTick(pushBounds)
})

onUnmounted(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  window.removeEventListener('resize', pushBounds)
  // Hide the embedded view when leaving the BUILD route — its dev-server PTY
  // and CDP attach stay alive in main, but the native overlay must not bleed
  // through to other top tabs (CHAT/CODE).
  const sessionId = activeSessionId.value
  if (sessionId) window.api.builderPreviewSetVisible(sessionId, false)
})

// When the active session changes (Run pressed, session crashed, project
// switched) re-show the embedded view and re-measure. Hide the previous
// session if there was one.
//
// `immediate: true` is load-bearing: when the user navigates back to BUILD
// with an existing session, activeSessionId is non-null from the first
// evaluation. Without immediate, the watch never fires and setVisible(true)
// is never called — the view stays hidden from the onUnmounted hide.
watch(
  activeSessionId,
  (next, prev) => {
    if (prev) window.api.builderPreviewSetVisible(prev, false)
    if (next) {
      window.api.builderPreviewSetVisible(next, true)
      nextTick(pushBounds)
    }
  },
  { immediate: true }
)

// Hide the native WebContentsView while any Reka UI overlay (modal, dropdown,
// context menu, popover) is open. The view is an OS-level surface that always
// paints above the renderer DOM, so HTML overlays are invisible beneath it.
watch(overlayActive, (isActive) => {
  const sessionId = activeSessionId.value
  if (!sessionId) return
  window.api.builderPreviewSetVisible(sessionId, !isActive)
})

defineExpose({ canvasEl })
</script>
