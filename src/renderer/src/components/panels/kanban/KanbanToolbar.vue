<template>
  <div class="kanban-toolbar">
    <UInput
      v-model="filterModel"
      size="sm"
      icon="i-lucide-search"
      placeholder="Filter cards…"
      class="kanban-toolbar__filter"
    />
    <div class="kanban-toolbar__actions">
      <UTooltip text="Fire all To-Do cards (coming soon)">
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-play"
          label="Fire To-Do"
          disabled
        />
      </UTooltip>
      <UTooltip text="Refresh board">
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-refresh-cw"
          :loading="refreshing"
          @click="emit('refresh')"
        />
      </UTooltip>
      <UTooltip text="Open board folder">
        <UButton
          size="xs"
          variant="ghost"
          color="neutral"
          icon="i-lucide-folder-open"
          @click="emit('open-folder')"
        />
      </UTooltip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  filter: string
  refreshing?: boolean
}>()

const emit = defineEmits<{
  'update:filter': [value: string]
  refresh: []
  'open-folder': []
}>()

const filterModel = computed({
  get: () => props.filter,
  set: (v: string) => emit('update:filter', v)
})
</script>

<style scoped>
.kanban-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border);
  background: color-mix(in oklab, var(--ui-bg) 90%, transparent);
  flex-shrink: 0;
}

.kanban-toolbar__filter {
  flex: 1;
  max-width: 240px;
}

.kanban-toolbar__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: auto;
}
</style>
