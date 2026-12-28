<template>
  <component
    :is="part.filePath ? 'button' : 'div'"
    :type="part.filePath ? 'button' : undefined"
    :title="part.filePath ? `Open ${part.filePath}` : undefined"
    class="block w-full max-w-[320px] rounded-lg border border-default/80 bg-elevated/50 px-3 py-2 text-left shadow-sm"
    :class="{ 'cursor-pointer transition-colors hover:bg-elevated': part.filePath }"
    @click="openFile"
  >
    <div class="flex items-center gap-1.5 min-w-0">
      <UIcon
        :name="icon"
        class="size-3.5 shrink-0 text-muted"
      />
      <span class="type-item-title text-default truncate">{{ part.title }}</span>
      <UBadge
        :label="CONTEXT_CARD_LABELS[part.cardType] ?? part.cardType"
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
          @click.stop="expandModalOpen = true"
        />
      </UTooltip>
    </div>
    <p
      v-if="part.summary"
      class="type-supporting text-muted mt-1 truncate"
    >
      {{ part.summary }}
    </p>
    <img
      v-if="part.thumbnailDataUri"
      :src="part.thumbnailDataUri"
      :alt="part.title"
      class="mt-1.5 max-h-40 w-full rounded-md border border-default bg-elevated object-contain"
      loading="lazy"
    />
    <pre
      v-if="part.excerpt"
      class="mt-1.5 max-h-32 overflow-hidden whitespace-pre-wrap break-words rounded-md bg-elevated px-2 py-1 font-mono type-supporting text-muted"
      >{{ part.excerpt }}</pre>
    <PlainTextPreviewModal
      v-if="canExpand"
      v-model:open="expandModalOpen"
      :title="part.title"
      :text="part.fullText ?? part.excerpt ?? ''"
    />
  </component>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import {
  CONTEXT_CARD_ICONS,
  CONTEXT_CARD_LABELS,
  isPlainTextContextCardType
} from '@renderer/utils/contextCardDisplay'
import PlainTextPreviewModal from './PlainTextPreviewModal.vue'

import type { ChatMessagePart } from '../../types'

const props = defineProps<{
  part: Extract<ChatMessagePart, { type: 'context-card' }>
}>()

const editorPanel = useEditorPanel()

const expandModalOpen = ref(false)
const canExpand = computed(
  () =>
    !props.part.filePath &&
    isPlainTextContextCardType(props.part.cardType) &&
    Boolean(props.part.fullText || props.part.excerpt)
)

const icon = computed(() =>
  props.part.isDirectory
    ? 'i-tabler-folder'
    : (CONTEXT_CARD_ICONS[props.part.cardType] ?? 'i-tabler-file')
)

function openFile(): void {
  if (!props.part.filePath) return
  // openFile reports its own failures (missing file, editor disabled).
  void editorPanel.openFile(props.part.filePath, { line: props.part.line })
}
</script>
