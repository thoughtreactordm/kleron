<template>
  <div class="flex flex-col h-full bg-elevated/30 border-l border-default">
    <!-- Header -->
    <div class="flex items-center justify-between px-3 py-2 border-b border-default shrink-0">
      <div class="flex items-center gap-2">
        <UIcon
          name="i-lucide-activity"
          class="size-4 text-muted"
        />
        <span class="text-sm font-medium text-default">Timeline</span>
      </div>
      <UButton
        size="2xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-x"
        aria-label="Close Timeline panel"
        @click="appStore.toggleTimelinePanel()"
      />
    </div>

    <!-- Timeline content -->
    <div class="flex-1 min-h-0 overflow-hidden">
      <Timeline />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAppStore } from '@renderer/stores/app'
import Timeline from '@renderer/components/Timeline.vue'

const appStore = useAppStore()
</script>
