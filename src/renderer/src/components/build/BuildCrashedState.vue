<template>
  <!--
    Phase X — WS-A — Crashed-state renderer.

    Shown when a preview session transitions to `crashed` (the user's dev
    server exited unexpectedly after having reached the `ready` state). Per
    charter §5.4 graceful-degradation, the crashed state retains and renders
    the last known good screenshot so the user doesn't lose visual context
    while they figure out what broke, surfaces the tail of the dev-server log
    for triage, and offers a single recovery affordance: Restart.

    Restart calls PreviewSessionManager.restart(sessionId) — it preserves the
    session id so the BUILD tab strip and any downstream UI keyed on the id
    stay put.
  -->
  <div class="flex flex-1 flex-col overflow-hidden">
    <div class="flex items-center gap-2 border-b border-default bg-error/10 px-3 py-2 text-xs">
      <UIcon name="i-lucide-alert-triangle" class="size-4 text-error" />
      <span class="font-medium text-default">Dev server crashed</span>
      <span class="truncate text-muted">
        The preview process for {{ session.url ?? 'this session' }} exited unexpectedly. The last
        known frame is shown below.
      </span>
      <UButton
        label="Restart"
        icon="i-lucide-refresh-cw"
        size="2xs"
        color="primary"
        class="ml-auto shrink-0"
        :loading="isRestarting"
        @click="onRestart"
      />
    </div>

    <div class="relative flex flex-1 items-center justify-center overflow-hidden bg-default p-4">
      <img
        v-if="session.lastScreenshotDataUri"
        :src="session.lastScreenshotDataUri"
        alt="Last known preview frame"
        class="max-h-full max-w-full rounded border border-default object-contain opacity-60"
      />
      <div v-else class="flex flex-col items-center gap-2 text-muted">
        <UIcon name="i-lucide-image-off" class="size-10" />
        <p class="text-sm">No screenshot was captured before the crash.</p>
      </div>
      <div
        class="pointer-events-none absolute inset-0 flex items-center justify-center text-xs font-medium uppercase tracking-wide text-muted"
      >
        <span class="rounded bg-default/90 px-2 py-1">Last frame</span>
      </div>
    </div>

    <div
      v-if="session.lastErrorLog"
      class="flex max-h-48 shrink-0 flex-col border-t border-default bg-elevated"
    >
      <div class="flex items-center gap-2 border-b border-default px-3 py-1 text-xs text-muted">
        <UIcon name="i-lucide-terminal" class="size-3.5" />
        <span>Dev-server log tail</span>
      </div>
      <pre
        class="overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed text-default whitespace-pre-wrap"
        >{{ session.lastErrorLog }}</pre
      >
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'
import type { PreviewSession } from '@shared/builder/preview'

const props = defineProps<{ session: PreviewSession }>()

const previewStore = usePreviewSessionsStore()
const toast = useToast()
const isRestarting = ref(false)

async function onRestart(): Promise<void> {
  if (isRestarting.value) return
  isRestarting.value = true
  try {
    await previewStore.restart(props.session.id)
  } catch (err) {
    toast.add({
      title: 'Failed to restart preview',
      description: (err as Error).message,
      icon: 'i-lucide-x-circle',
      color: 'error'
    })
  } finally {
    isRestarting.value = false
  }
}
</script>
