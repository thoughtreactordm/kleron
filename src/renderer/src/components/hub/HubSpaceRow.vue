<template>
  <!-- One compact row in the Hub's Spaces column (Pinned, Inactive). Two roots:
       the row and its overflow menu are siblings inside the parent's `group
       relative` wrapper, since a button can't hold another button. -->
  <!-- A div while renaming: an input can't sit inside a button. -->
  <UButton
    :as="renaming ? 'div' : 'button'"
    color="neutral"
    variant="ghost"
    size="sm"
    class="w-full gap-2 pe-8 font-normal text-toned"
    @click="!renaming && emit('open')"
  >
    <slot name="lead" />
    <SpaceMark
      :space="row.space"
      size="sm"
      class="text-[10px] text-dimmed"
    />
    <UInput
      v-if="renaming"
      v-model="draft"
      size="xs"
      autofocus
      class="min-w-0 flex-1"
      aria-label="Space name"
      @click.stop
      @keydown.stop
      @keydown.enter="emit('commit')"
      @keydown.escape="emit('cancel')"
      @blur="emit('commit')"
    />
    <span
      v-else
      class="min-w-0 flex-1 truncate text-start"
      >{{ row.entry.name }}</span
    >
    <span class="shrink-0 text-xs text-dimmed group-hover:invisible group-focus-within:invisible">
      {{ row.when }}
    </span>
  </UButton>
  <UDropdownMenu
    :items="items"
    :content="{ align: 'end', onCloseAutoFocus: keepFocus }"
    size="sm"
  >
    <UButton
      icon="i-lucide-ellipsis"
      :aria-label="`Actions for ${row.entry.name}`"
      color="neutral"
      variant="ghost"
      size="xs"
      class="absolute end-1 top-1/2 -translate-y-1/2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100"
    />
  </UDropdownMenu>
</template>

<script lang="ts">
import type { SpaceEntry } from '@shared/spaces'
import type { StripSpace } from '@renderer/composables/useSpacesStrip'

/** A registry entry with what the column shows for it. */
export interface SpaceRowData {
  entry: SpaceEntry
  space: StripSpace
  /** when it was last opened, as "3d ago" */
  when: string
}
</script>

<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import SpaceMark from './SpaceMark.vue'

defineProps<{
  row: SpaceRowData
  renaming: boolean
  items: DropdownMenuItem[][]
  /** Passed to the menu's onCloseAutoFocus, to keep focus in an inline rename. */
  keepFocus: (e: Event) => void
}>()
const draft = defineModel<string>('draft', { required: true })
const emit = defineEmits<{ open: []; commit: []; cancel: [] }>()
</script>
