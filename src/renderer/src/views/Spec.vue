<template>
  <div class="flex h-full overflow-hidden">
    <!-- Left: Spec editor placeholder (~60%) -->
    <div class="flex-[6] min-w-0 flex items-center justify-center border-r border-default">
      <div class="text-center text-muted">
        <UIcon name="i-lucide-file-text" class="mx-auto mb-3 size-10 text-neutral-600" />
        <p class="text-sm">Spec editor — coming in Phase 1</p>
      </div>
    </div>

    <!-- Right: Timeline (~40%) -->
    <div class="flex-[4] min-w-[240px] min-h-0">
      <Timeline />
    </div>
  </div>
</template>

<script setup lang="ts">
import Timeline from '@renderer/components/Timeline.vue'
</script>
