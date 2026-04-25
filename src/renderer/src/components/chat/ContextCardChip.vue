<template>
  <div class="flex flex-col">
    <UPopover
      :content="{ side: 'top', align: 'center', sideOffset: 8 }"
      :ui="{ content: 'max-w-md' }"
      :disabled="expanded"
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

    <div
      v-if="expanded && previewText"
      class="mt-1 max-w-[200px] rounded bg-elevated/50 px-2 py-1 text-[11px] leading-tight text-muted line-clamp-3"
    >
      {{ previewText }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ContextCard, ContextCardType } from '@shared/contextCards'
import ContextCardPreview from './ContextCardPreview.vue'

const props = defineProps<{
  card: ContextCard
  expanded?: boolean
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
  const screenshotUri = meta?.screenshotDataUri
  if (typeof screenshotUri === 'string') return screenshotUri
  if (meta?.category !== 'image') return null
  const content = props.card.content
  return typeof content === 'string' && content.startsWith('data:image') ? content : null
})

const previewText = computed(() => {
  if (props.card.preview) return props.card.preview
  const c = props.card.content
  return typeof c === 'string' ? c.slice(0, 200) : ''
})
</script>
