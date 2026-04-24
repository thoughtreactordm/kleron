<template>
  <UPopover
    :content="{ side: 'top', align: 'center', sideOffset: 8 }"
    :ui="{ content: 'max-w-md' }"
  >
    <UButton
      variant="subtle"
      size="sm"
    >
      <img
        v-if="thumbnailUrl"
        :src="thumbnailUrl"
        :alt="card.title"
        class="size-3.5 shrink-0 rounded object-cover"
      />
      <UIcon
        v-else
        :name="typeIcon"
        class="size-3.5 shrink-0 text-muted"
      />
      <span class="max-w-[120px] truncate">{{ card.title }}</span>
      <span
        class="ml-0.5 inline-flex rounded-full p-0.5 text-muted/60 transition-colors hover:text-error hover:bg-error/10"
        role="button"
        tabindex="-1"
        aria-label="Remove card"
        @click.stop="$emit('remove', card.id)"
      >
        <UIcon
          name="i-lucide-x"
          class="size-3"
        />
      </span>
    </UButton>

    <template #content>
      <ContextCardPreview :card="card" />
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ContextCard, ContextCardType } from '@shared/contextCards'
import ContextCardPreview from './ContextCardPreview.vue'

const props = defineProps<{
  card: ContextCard
}>()

defineEmits<{
  remove: [id: string]
}>()

const ICON_MAP: Record<ContextCardType, string> = {
  file: 'i-lucide-file',
  'code-selection': 'i-lucide-code',
  'terminal-output': 'i-lucide-terminal',
  'timeline-event': 'i-lucide-clock',
  'element-selection': 'i-lucide-mouse-pointer',
  insight: 'i-lucide-lightbulb',
  'git-diff': 'i-lucide-git-branch',
  'kanban-card': 'i-lucide-kanban',
  'widget-output': 'i-lucide-layout-grid'
}

const typeIcon = computed(() => ICON_MAP[props.card.type] ?? 'i-lucide-file')

const thumbnailUrl = computed(() => {
  const meta = props.card.source?.metadata
  if (meta?.category !== 'image') return null
  const content = props.card.content
  return typeof content === 'string' && content.startsWith('data:image') ? content : null
})
</script>
