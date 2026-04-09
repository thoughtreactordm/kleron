<template>
  <!--
    Phase X — BUILD view shell. Per WS-A §Exit criteria #1: registers as the
    third top tab between CHAT and CODE. The body picks one of three states
    based on the current project's ProjectSupport descriptor:

      • currentProjectSupport.mode === 'preview-only' → BuildUnsupportedState
      • there are no active sessions for this worktree → BuildEmptyState
      • a session exists → canvas region (placeholder until the mount card lands)

    Beta mode shows a dismissible warning banner above the canvas but otherwise
    behaves like full mode. Run is never blocked by mode (resolved OQ#2).
  -->
  <div class="flex h-full flex-col overflow-hidden">
    <BuildTabStrip />

    <div
      v-if="showBetaBanner"
      class="flex items-center gap-2 border-b border-default bg-warning/10 px-3 py-1.5 text-xs"
    >
      <UIcon name="i-lucide-flask-conical" class="size-3.5 text-warning" />
      <span class="text-default">
        Beta framework support — preview, insights and verification work, but the picker and live
        edit are disabled until the {{ frameworkLabel }}
        adapter ships.
      </span>
      <UButton
        icon="i-lucide-x"
        size="2xs"
        variant="ghost"
        color="neutral"
        class="ml-auto"
        @click="betaBannerDismissed = true"
      />
    </div>

    <div class="flex items-center justify-between border-b border-default px-3 py-1.5">
      <div class="text-xs text-muted">
        {{ statusLine }}
      </div>
      <BuildRunButton />
    </div>

    <BuildCanvasRegion>
      <!--
        Crashed state takes precedence over every other fallback: once the dev
        server has died, the embedded WebContentsView has been disposed and
        the slot is the only thing rendering in the canvas. BuildCrashedState
        shows the last-known-good screenshot, log tail, and a Restart button.
      -->
      <BuildCrashedState v-if="crashedSession" :session="crashedSession" />
      <!--
        Missing-source-map graceful degradation (charter §5.4): preview-only
        projects still get to Run, so once a session exists the canvas behaves
        normally and the WebContentsView paints over this slot. Only show the
        blocking explanation when there is no active session to render.
      -->
      <BuildUnsupportedState v-else-if="isPreviewOnly && !hasActiveSession" />
      <BuildEmptyState v-else-if="!hasActiveSession" />
      <!--
        When a session is active, the WebContentsView in main mounts as a
        native overlay positioned over this slot via builder:preview:setBounds.
        The fallback text below is hidden by the overlay once the embed paints
        and exists only for the brief 'starting' window between create() and
        the first URL detection.
      -->
      <div v-else class="flex flex-1 items-center justify-center text-xs text-muted">
        Starting preview…
      </div>
    </BuildCanvasRegion>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import BuildTabStrip from '@renderer/components/build/BuildTabStrip.vue'
import BuildEmptyState from '@renderer/components/build/BuildEmptyState.vue'
import BuildUnsupportedState from '@renderer/components/build/BuildUnsupportedState.vue'
import BuildCrashedState from '@renderer/components/build/BuildCrashedState.vue'
import BuildCanvasRegion from '@renderer/components/build/BuildCanvasRegion.vue'
import BuildRunButton from '@renderer/components/build/BuildRunButton.vue'

const appStore = useAppStore()
const previewStore = usePreviewSessionsStore()

const betaBannerDismissed = ref(false)

const support = computed(() => previewStore.currentProjectSupport)
const isPreviewOnly = computed(() => support.value?.mode === 'preview-only')
const isBeta = computed(() => support.value?.mode === 'beta')
const showBetaBanner = computed(() => isBeta.value && !betaBannerDismissed.value)

const hasActiveSession = computed(() => {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return false
  // Until the mount card lands, sessions is always empty. Keyed by worktreeId
  // here so the lookup remains correct once sessions start populating.
  return previewStore.sessions.some((s) => s.projectRoot === projectPath)
})

/**
 * The crashed session for the active project, if any. Surfacing this as its
 * own ref lets the template pick the crashed-state renderer before any of
 * the other fallbacks (empty / preview-only) get a chance to match, and also
 * gives BuildCrashedState the session object it needs to render screenshot
 * + log tail.
 */
const crashedSession = computed(() => {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return null
  return (
    previewStore.sessions.find(
      (s) => s.projectRoot === projectPath && s.status === 'crashed'
    ) ?? null
  )
})

const frameworkLabel = computed(() => {
  switch (support.value?.framework) {
    case 'react-vite':
      return 'React'
    case 'astro':
      return 'Astro'
    case 'svelte-kit':
      return 'Svelte'
    default:
      return 'framework'
  }
})

const statusLine = computed(() => {
  if (!appStore.currentProject) return 'No project open'
  if (previewStore.isDetecting) return 'Detecting project capabilities…'
  if (!support.value) return 'Project capabilities unknown'
  return support.value.reason
})

// Trigger detection on mount and whenever the active project changes. The
// store caches the result so view re-mounts don't re-run detection unless the
// project actually changed.
async function refreshDetection(): Promise<void> {
  const path = appStore.currentProject?.path ?? null
  await previewStore.detectSupport(path)
}

onMounted(refreshDetection)
watch(() => appStore.currentProject?.path, refreshDetection)
</script>
