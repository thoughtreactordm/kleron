<template>
  <!--
    The Run / Stop control for the BUILD view. Calls into
    PreviewSessionManager via the builder:preview:create + start IPC channels.
    Disabled when no devCommand could be detected — the manual URL entry path
    is reserved for a follow-up card. Run is NEVER blocked by mode (resolved
    OQ#2): full / beta / preview-only all light up Run as long as a dev
    command exists.
  -->
  <UButton
    :label="label"
    :icon="icon"
    :color="color"
    :disabled="disabled"
    :loading="loading"
    size="sm"
    @click="onClick"
  />
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAppStore } from '@renderer/stores/app'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'

const appStore = useAppStore()
const previewStore = usePreviewSessionsStore()
const toast = useToast()

const support = computed(() => previewStore.currentProjectSupport)
const isStarting = ref(false)

/** Session for the currently-open project, if one exists. */
const activeSession = computed(() => {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return null
  return previewStore.sessions.find((s) => s.projectRoot === projectPath) ?? null
})

const isRunning = computed(() => {
  const status = activeSession.value?.status
  return status === 'starting' || status === 'ready'
})

/** True when the existing session is in the crashed state — Run becomes Restart. */
const isCrashed = computed(() => activeSession.value?.status === 'crashed')

const loading = computed(() => previewStore.isDetecting || isStarting.value)

const disabled = computed(() => {
  if (loading.value) return true
  if (!appStore.currentProject) return true
  if (isRunning.value) return false // Stop is always allowed when running
  if (!support.value) return true
  return support.value.devCommand === null
})

const label = computed(() => {
  if (isRunning.value) return 'Stop'
  if (isCrashed.value) return 'Restart'
  return 'Run'
})
const icon = computed(() => {
  if (isRunning.value) return 'i-lucide-square'
  if (isCrashed.value) return 'i-lucide-refresh-cw'
  return 'i-lucide-play'
})
const color = computed<'primary' | 'neutral'>(() => {
  if (isRunning.value) return 'neutral'
  if (isCrashed.value) return 'primary'
  return support.value?.mode === 'full' ? 'primary' : 'neutral'
})

async function onClick(): Promise<void> {
  const projectPath = appStore.currentProject?.path
  if (!projectPath) return

  if (isRunning.value && activeSession.value) {
    try {
      await previewStore.stop(activeSession.value.id)
    } catch (err) {
      toast.add({
        title: 'Failed to stop preview',
        description: (err as Error).message,
        icon: 'i-lucide-x-circle',
        color: 'error'
      })
    }
    return
  }

  // Crashed session: restart in place rather than spawning a duplicate. This
  // preserves the session id so the BUILD tab strip and any downstream UI
  // keyed on it stay put through the crash → recovery cycle.
  if (isCrashed.value && activeSession.value) {
    isStarting.value = true
    try {
      await previewStore.restart(activeSession.value.id)
    } catch (err) {
      toast.add({
        title: 'Failed to restart preview',
        description: (err as Error).message,
        icon: 'i-lucide-x-circle',
        color: 'error'
      })
    } finally {
      isStarting.value = false
    }
    return
  }

  if (!support.value?.devCommand) return
  isStarting.value = true
  try {
    await previewStore.createAndStart({
      // No worktree manager wiring in this card — use projectPath as the
      // worktree key so single-project flows work end-to-end. The worktree
      // integration card will replace this with a real worktreeId lookup.
      worktreeId: projectPath,
      projectRoot: projectPath,
      devCommand: support.value.devCommand,
      projectSupport: support.value
    })
  } catch (err) {
    toast.add({
      title: 'Failed to start preview',
      description: (err as Error).message,
      icon: 'i-lucide-x-circle',
      color: 'error'
    })
  } finally {
    isStarting.value = false
  }
}
</script>
