<template>
  <div class="flex flex-col h-full overflow-hidden bg-elevated font-mono text-sm">
    <!-- Panel header with tabs and controls -->
    <div class="flex items-center justify-between border-b border-default px-2 shrink-0">
      <!-- Tab strip -->
      <div class="flex items-center">
        <button type="button" class="px-3 py-1.5 text-xs border-b-2 border-primary text-default">
          shell
        </button>
      </div>

      <!-- Controls -->
      <div class="flex items-center gap-1">
        <UButton
          icon="i-lucide-plus"
          size="xs"
          variant="ghost"
          color="neutral"
          title="New terminal"
          disabled
        />
        <UButton
          icon="i-lucide-x"
          size="xs"
          variant="ghost"
          color="neutral"
          title="Close panel"
          @click="store.toggleTerminalPanel()"
        />
      </div>
    </div>

    <!-- Terminal body placeholder -->
    <div class="flex-1 flex items-center justify-center text-muted">
      <div class="text-center">
        <UIcon name="i-lucide-terminal" class="size-8 mx-auto mb-2 text-neutral-600" />
        <p class="text-xs">Terminal integration coming in Phase 1</p>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAppStore } from '@renderer/stores/app'

const store = useAppStore()
</script>
