<template>
  <UContextMenu :items="menuItems">
    <div @contextmenu.capture="onContextMenu">
      <UTree
        :items="items"
        :get-key="(item: ProseNavItem) => item.key"
        :model-value="activeItem"
        :expanded="expanded"
        color="neutral"
        size="sm"
        :ui="{ linkLabel: 'truncate' }"
        @update:expanded="(keys: string[]) => emit('update:expanded', keys)"
        @select="onSelect"
      >
        <template #item-label="{ item }">
          <span
            :data-prose-key="item.key"
            :title="item.tooltip"
          >
            {{ item.label }}
          </span>
        </template>
      </UTree>
    </div>
  </UContextMenu>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { ProseRef } from '@shared/prose'

/** A row in any navigator section. Keys are absolute `/` paths, or `tab:<id>` for unsaved tabs. */
export interface ProseNavItem {
  key: string
  label: string
  icon?: string
  trailingIcon?: string
  disabled?: boolean
  kind: 'file' | 'dir' | 'placeholder' | 'tab'
  /** Absolute path of a file or folder. */
  path?: string
  ref?: ProseRef
  tabId?: string
  tooltip?: string
  children?: ProseNavItem[]
}

const props = defineProps<{
  items: ProseNavItem[]
  activeKey: string | null
  expanded?: string[]
  contextItems?: (item: ProseNavItem) => ContextMenuItem[][]
}>()

const emit = defineEmits<{
  open: [item: ProseNavItem]
  'update:expanded': [keys: string[]]
}>()

function find(items: ProseNavItem[], key: string): ProseNavItem | undefined {
  for (const item of items) {
    if (item.key === key) return item
    const hit = item.children && find(item.children, key)
    if (hit) return hit
  }
  return undefined
}

// Highlighting follows the active tab only: clicks never set selection.
const activeItem = computed(() =>
  props.activeKey ? find(props.items, props.activeKey) : undefined
)

function onSelect(e: Event, item: ProseNavItem): void {
  e.preventDefault()
  if (item.kind !== 'dir' && item.kind !== 'placeholder') emit('open', item)
}

// One menu for the whole tree, filled from whichever row was right-clicked.
const target = ref<ProseNavItem | null>(null)
const menuItems = computed(() =>
  target.value && props.contextItems ? props.contextItems(target.value) : []
)

function onContextMenu(e: MouseEvent): void {
  const row = (e.target as HTMLElement).closest('[data-slot="link"]')
  const key = row?.querySelector<HTMLElement>('[data-prose-key]')?.dataset.proseKey
  target.value = key ? (find(props.items, key) ?? null) : null
}
</script>
