<template>
  <NodeViewWrapper :class="['my-2.5 rounded-md border px-3 py-2', TONE_CLASSES[tone.color]]">
    <div
      contenteditable="false"
      class="flex items-center gap-1"
    >
      <UDropdownMenu
        :items="typeItems"
        :content="{ align: 'start' }"
        :disabled="!editor.isEditable"
      >
        <UButton
          :icon="tone.icon"
          :label="tone.label"
          :color="tone.color"
          variant="ghost"
          size="xs"
          trailing-icon="i-lucide-chevron-down"
          aria-label="Callout type"
        />
      </UDropdownMenu>
      <UInput
        v-model="title"
        variant="none"
        size="sm"
        placeholder="Title"
        aria-label="Callout title"
        class="min-w-0 flex-1"
        :ui="{ base: 'font-semibold' }"
        :disabled="!editor.isEditable"
      />
    </div>
    <NodeViewContent class="px-1" />
  </NodeViewWrapper>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { NodeViewContent, NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
import type { DropdownMenuItem } from '@nuxt/ui'
import { CALLOUT_TYPES, calloutTone, type CalloutTone } from '@renderer/utils/proseRichBlocks'

/**
 * `> [!type] Title` callouts (WS27-17): a type menu and a title above the
 * editable body. The title is kept as written (markdown and all), and a type
 * changed from the menu keeps the case it was written in (`[!NOTE]` → `[!TIP]`).
 */
const props = defineProps(nodeViewProps)

// Full class strings, so Tailwind sees them.
const TONE_CLASSES: Record<CalloutTone['color'], string> = {
  primary: 'border-primary/30 bg-primary/5',
  info: 'border-info/30 bg-info/5',
  success: 'border-success/30 bg-success/5',
  warning: 'border-warning/30 bg-warning/5',
  error: 'border-error/30 bg-error/5',
  neutral: 'border-default bg-elevated/50'
}

const type = computed(() => (props.node.attrs.type as string) || 'note')
const tone = computed(() => calloutTone(type.value))

const title = computed({
  get: () => (props.node.attrs.title as string) ?? '',
  set: (value: string) => props.updateAttributes({ title: value.replace(/\s*\n\s*/g, ' ') })
})

const typeItems = computed<DropdownMenuItem[]>(() => {
  const upper = type.value === type.value.toUpperCase()
  return Object.entries(CALLOUT_TYPES).map(([key, t]) => ({
    label: t.label,
    icon: t.icon,
    active: tone.value === t,
    onSelect: () => props.updateAttributes({ type: upper ? key.toUpperCase() : key })
  }))
})
</script>
