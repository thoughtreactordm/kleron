<template>
  <!--
    Empty state shown when the current worktree HAS Builder Mode support
    available (mode = full | beta) but no preview session has been spawned yet.
    Directs the user to click Run to spawn one. The actual Run button lives in
    BuildRunButton, which composes this state via Build.vue.
  -->
  <div class="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
    <UIcon name="i-lucide-monitor-play" class="size-12 text-muted" />
    <div class="flex flex-col gap-1">
      <h2 class="text-lg font-medium">No active preview</h2>
      <p class="max-w-md text-sm text-muted">
        Click
        <span class="font-mono text-default">Run</span>
        to spawn this project's dev server and mount it as a live preview. Once the URL is detected,
        the BUILD canvas takes over and you can start inspecting elements.
      </p>
    </div>
    <div
      v-if="devCommand"
      class="flex items-center gap-2 rounded border border-default bg-elevated px-3 py-1.5"
    >
      <UIcon name="i-lucide-terminal" class="size-3.5 text-muted" />
      <code class="text-xs">{{ devCommand }}</code>
    </div>
    <slot name="actions" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { usePreviewSessionsStore } from '@renderer/stores/previewSessions'

const previewStore = usePreviewSessionsStore()

const devCommand = computed(() => previewStore.currentProjectSupport?.devCommand ?? null)
</script>
