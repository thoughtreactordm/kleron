<template>
  <div class="max-h-80 w-80 overflow-auto p-3">
    <!-- Header -->
    <div class="mb-2 flex items-center gap-2">
      <UIcon
        :name="typeIcon"
        class="size-4 shrink-0 text-muted"
      />
      <span class="type-item-title text-highlighted truncate">{{ card.title }}</span>
      <UBadge
        :label="typeLabel"
        size="sm"
        color="neutral"
        variant="subtle"
        class="ml-auto shrink-0"
      />
      <UTooltip
        v-if="canExpand"
        text="Expand"
      >
        <UButton
          icon="i-tabler-arrows-maximize"
          size="xs"
          variant="ghost"
          color="neutral"
          aria-label="Expand"
          @click.stop="emit('expand')"
        />
      </UTooltip>
    </div>

    <!-- Summary -->
    <p
      v-if="card.summary"
      class="mb-2 text-xs text-muted leading-relaxed"
    >
      {{ card.summary }}
    </p>

    <!-- Element screenshot -->
    <div
      v-if="screenshotUrl"
      class="mb-2 rounded-md border border-default overflow-hidden"
    >
      <img
        :src="screenshotUrl"
        :alt="card.title"
        class="max-h-48 w-full object-contain bg-elevated"
      />
    </div>

    <!-- Image content -->
    <div
      v-if="imageUrl"
      class="rounded-md border border-default overflow-hidden"
    >
      <img
        :src="imageUrl"
        :alt="card.title"
        class="max-h-64 w-full object-contain bg-elevated"
      />
    </div>

    <!-- Text/code content -->
    <div
      v-else-if="contentText"
      class="rounded-md border border-default overflow-hidden"
    >
      <CodePreview
        v-if="isCodeContent"
        :code="contentText"
        :language="contentLanguage"
        :show-line-numbers="false"
      />
      <pre
        v-else
        class="whitespace-pre-wrap break-words p-2 text-xs text-default font-mono bg-elevated"
        >{{ contentText }}</pre>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ContextCard } from '@shared/contextCards'
import CodePreview from '@renderer/components/shared/CodePreview.vue'
import {
  CODE_CONTEXT_CARD_TYPES,
  CONTEXT_CARD_ICONS,
  CONTEXT_CARD_LABELS,
  isPlainTextContextCardType
} from '@renderer/utils/contextCardDisplay'

const props = defineProps<{
  card: ContextCard
}>()

const emit = defineEmits<{ expand: [] }>()

const typeIcon = computed(() => CONTEXT_CARD_ICONS[props.card.type] ?? 'i-tabler-file')
const typeLabel = computed(() => CONTEXT_CARD_LABELS[props.card.type] ?? props.card.type)

const isCodeContent = computed(() => CODE_CONTEXT_CARD_TYPES.has(props.card.type))

const screenshotUrl = computed(() => {
  const uri = props.card.source?.metadata?.screenshotDataUri
  return typeof uri === 'string' ? uri : null
})

const imageUrl = computed(() => {
  const meta = props.card.source?.metadata
  if (meta?.category !== 'image') return null
  const content = props.card.content
  return typeof content === 'string' && content.startsWith('data:image') ? content : null
})

const contentText = computed(() => {
  if (imageUrl.value) return ''
  if (props.card.preview) return props.card.preview
  if (typeof props.card.content === 'string') return props.card.content
  if (props.card.content != null) return JSON.stringify(props.card.content, null, 2)
  return ''
})

const contentLanguage = computed(() => {
  if (props.card.type === 'git-diff') return 'diff'
  if (props.card.type === 'code-selection' || props.card.type === 'file') {
    const ext = props.card.title.split('.').pop()?.toLowerCase()
    if (ext) return ext
  }
  return 'typescript'
})

const canExpand = computed(
  () =>
    isPlainTextContextCardType(props.card.type) &&
    !imageUrl.value &&
    !screenshotUrl.value &&
    (typeof props.card.content === 'string'
      ? props.card.content.length > 0
      : contentText.value.length > 0)
)
</script>
