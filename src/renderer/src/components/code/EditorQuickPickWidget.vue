<template>
  <!-- `bg-elevated` overrides the `subtle` variant's `bg-elevated/50`: a
       floating list is unreadable with the document showing through it. -->
  <UCard
    v-if="request"
    variant="subtle"
    class="fx-overlay bg-elevated absolute top-2 left-1/2 z-20 w-[min(38rem,calc(100%-2rem))] -translate-x-1/2 shadow-lg"
    :ui="{ body: 'p-0 sm:p-0' }"
    @keydown.esc.stop.prevent="dismiss"
  >
    <UCommandPalette
      v-model:search-term="searchTerm"
      :groups="groups"
      :placeholder="request.placeholder"
      value-key="id"
      autofocus
      :close="{ onClick: dismiss }"
      :fuse="{
        fuseOptions: {
          ignoreLocation: true,
          threshold: 0.3,
          keys: ['label', 'suffix', 'description']
        },
        resultLimit: 200,
        matchAllWhenSearchEmpty: true
      }"
      :ui="{ root: 'min-h-0', viewport: 'max-h-80' }"
      @update:model-value="onSelect"
    >
      <!-- Depth is what is left of a symbol tree once it becomes a filterable
           list; the icon column carries it so the label column stays aligned. -->
      <template #item-leading="{ item }">
        <UIcon
          :name="rowOf(item).icon ?? 'i-tabler-circle-dot'"
          class="size-4 shrink-0 text-dimmed"
          :style="indentStyle(rowOf(item).depth)"
        />
      </template>

      <template #empty>
        <div class="flex flex-col items-center justify-center gap-1 py-6 text-muted">
          <UIcon
            name="i-tabler-search-off"
            class="size-5"
          />
          <span class="text-sm">{{ request.emptyMessage }}</span>
        </div>
      </template>
    </UCommandPalette>
  </UCard>
</template>

<script setup lang="ts">
/**
 * The list half of the LSP navigation commands — "find all references" and
 * "go to symbol in file".
 *
 * Same division of labour as the find and go-to-line widgets: the command in
 * `codemirror/lsp/navigation.ts` decides what belongs in the list, the
 * `editorOverlay` facet carries the request across, and this component decides
 * what it looks like. Filtering, keyboard navigation and the empty state are
 * `UCommandPalette`'s, which is also why it floats over the document in a card
 * rather than opening a modal — a jump-to-place list should not dim the place
 * you are jumping from.
 */

import { computed, ref } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import type { QuickPickRequest } from '@renderer/codemirror'

const props = defineProps<{
  /** Restores focus to the document when the list closes. */
  focusEditor: () => void
}>()

/** A row, in `UCommandPalette`'s vocabulary plus the id we dispatch on. */
interface PickRow extends CommandPaletteItem {
  id: string
  depth?: number
}

const request = ref<QuickPickRequest | null>(null)
const searchTerm = ref('')

const groups = computed<CommandPaletteGroup<PickRow>[]>(() => {
  const current = request.value
  if (!current) return []
  return [
    {
      id: 'results',
      label: current.title,
      items: current.items.map((item) => ({
        id: item.id,
        label: item.label,
        // `suffix` is the dimmed trailing text, `description` the second row —
        // so a reference reads "file.ts:12  src/renderer/…" over the line of
        // source it points at.
        suffix: item.description,
        description: item.detail,
        icon: item.icon,
        depth: item.depth
      }))
    }
  ]
})

/**
 * Setting `value-key` narrows the slot's item type to `{ id }`, so the extra
 * fields the group put on the row are invisible to the template until they are
 * named again here.
 */
function rowOf(item: unknown): PickRow {
  return item as PickRow
}

/** Nesting, capped: past six levels the indent costs more than it explains. */
function indentStyle(depth: number | undefined): Record<string, string> | undefined {
  return depth ? { marginLeft: `${Math.min(depth, 6) * 0.75}rem` } : undefined
}

function onSelect(value: unknown): void {
  const current = request.value
  if (!current || typeof value !== 'string') return

  const picked = current.items.find((item) => item.id === value)
  request.value = null
  searchTerm.value = ''
  if (picked) current.onPick(picked)
}

function dismiss(): void {
  if (!request.value) return
  request.value = null
  searchTerm.value = ''
  props.focusEditor()
}

function open(next: QuickPickRequest): void {
  searchTerm.value = ''
  request.value = next
}

defineExpose({ open, close: dismiss, isOpen: computed(() => request.value !== null) })
</script>
