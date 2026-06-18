<template>
  <div class="group/chip flex flex-col">
    <UPopover
      :content="{ side: 'top', align: 'center', sideOffset: 8 }"
      :ui="{ content: 'max-w-md' }"
      :disabled="expanded"
    >
      <div class="relative">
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

        <!-- Quick action buttons on hover -->
        <div
          class="absolute -top-7 left-1/2 -translate-x-1/2 flex items-center gap-0.5 rounded-md border border-default bg-default px-1 py-0.5 shadow-sm opacity-0 transition-opacity group-hover/chip:opacity-100 pointer-events-none group-hover/chip:pointer-events-auto"
        >
          <UTooltip
            v-for="action in QUICK_ACTIONS"
            :key="action.label"
            :text="action.label"
          >
            <button
              class="rounded p-0.5 text-muted hover:text-default hover:bg-elevated transition-colors"
              :aria-label="action.label"
              @click.stop="$emit('action', action.verb, card)"
            >
              <UIcon
                :name="action.icon"
                class="size-3"
              />
            </button>
          </UTooltip>
        </div>
      </div>

      <template #content>
        <ContextCardPreview :card="card" />
      </template>
    </UPopover>

    <div
      v-if="expanded && previewText"
      class="mt-1 max-w-[200px] rounded bg-elevated/50 px-2 py-1 type-micro leading-tight text-muted line-clamp-3"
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
  action: [verb: string, card: ContextCard]
}>()

const QUICK_ACTIONS = [
  { verb: 'Explain', label: 'Explain', icon: 'i-lucide-book-open' },
  { verb: 'Write tests for', label: 'Test', icon: 'i-lucide-test-tubes' },
  { verb: 'Refactor', label: 'Refactor', icon: 'i-lucide-wrench' },
  { verb: 'Review', label: 'Review', icon: 'i-lucide-scan-eye' }
] as const

const ICON_MAP: Record<ContextCardType, string> = {
  file: 'i-lucide-file',
  'code-selection': 'i-lucide-code',
  'terminal-output': 'i-lucide-terminal',
  'element-selection': 'i-lucide-mouse-pointer',
  insight: 'i-lucide-lightbulb',
  'git-diff': 'i-lucide-git-branch',
  'kanban-card': 'i-lucide-kanban',
  'professor-tip': 'i-lucide-graduation-cap',
  'widget-output': 'i-lucide-layout-grid',
  image: 'i-lucide-image',
  'pasted-text': 'i-lucide-clipboard-paste'
}

const typeIcon = computed(() => ICON_MAP[props.card.type] ?? 'i-lucide-file')

const thumbnailUrl = computed(() => {
  const meta = props.card.source?.metadata
  const screenshotUri = meta?.screenshotDataUri
  if (typeof screenshotUri === 'string') return screenshotUri
  if (props.card.type === 'image' || meta?.category === 'image') {
    const content = props.card.content
    return typeof content === 'string' && content.startsWith('data:image') ? content : null
  }
  return null
})

const previewText = computed(() => {
  if (props.card.preview) return props.card.preview
  const c = props.card.content
  return typeof c === 'string' ? c.slice(0, 200) : ''
})
</script>
