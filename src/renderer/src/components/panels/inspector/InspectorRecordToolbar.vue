<template>
  <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-default px-3 py-1.5">
    <slot />
    <span class="type-supporting ml-auto text-muted">
      {{ countLabel }}
    </span>
    <UTooltip :text="type.writable ? 'Edit the selected record' : 'View the selected record'">
      <UButton
        :icon="type.writable ? 'i-lucide-square-pen' : 'i-lucide-eye'"
        size="xs"
        color="neutral"
        variant="ghost"
        :aria-label="type.writable ? 'Edit selected record' : 'View selected record'"
        :disabled="!selected"
        @click="selected && emit('open', selected)"
      />
    </UTooltip>
    <UTooltip text="Add the selected record to the chat as context">
      <UButton
        icon="i-lucide-message-square-plus"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Add selected record to chat"
        :disabled="!selected"
        @click="addToChat"
      />
    </UTooltip>
  </div>
  <UAlert
    v-if="truncated"
    color="neutral"
    variant="subtle"
    icon="i-lucide-info"
    :description="`Showing the first ${count} records. Use the table view to search the rest.`"
    class="shrink-0 rounded-none"
  />
</template>

<script setup lang="ts">
// The toolbar the tree and timeline views share: what's shown, and the
// selected record's actions (open it, add it to chat). The table has its own,
// with search and filters.
import { computed } from 'vue'
import type { ModelRecord, ModelType } from '@shared/projectModel'
import { buildEntityCard } from '@renderer/utils/entityContextCard'
import { useContextCardsStore } from '@renderer/stores/contextCards'

const props = defineProps<{
  type: ModelType
  panelId: string
  count: number
  truncated: boolean
  selected: ModelRecord | undefined
}>()

const emit = defineEmits<{ open: [record: ModelRecord] }>()

const countLabel = computed(() => `${props.count} ${props.count === 1 ? 'record' : 'records'}`)

function addToChat(): void {
  if (props.selected) {
    useContextCardsStore().add(buildEntityCard(props.selected, props.type, props.panelId))
  }
}
</script>
