<template>
  <UContextMenu
    :items="menuItems"
    :content="{ onCloseAutoFocus }"
  >
    <div
      @contextmenu.capture="onContextMenu"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <!-- Rows render as divs so the draggable label inside isn't nested in a button -->
      <UTree
        :items="items"
        :get-key="(item: ProseNavItem) => item.key"
        :model-value="activeItem"
        :expanded="expanded"
        :as="{ link: 'div' }"
        color="neutral"
        size="sm"
        :ui="{ link: DROP_INDICATOR, linkLabel: 'flex-1 min-w-0 truncate' }"
        @update:expanded="(keys: string[]) => emit('update:expanded', keys)"
        @select="onSelect"
      >
        <template #item-label="{ item }">
          <slot
            v-if="item.key === editingKey"
            name="edit"
            :item="item"
          />
          <span
            v-else
            :data-prose-key="item.key"
            :title="item.tooltip"
            :draggable="draggableItem(item)"
            class="block truncate"
            @pointerdown="onPointerDown(item)"
            @dragstart="onDragStart($event, item)"
            @dragend="onDragEnd($event, item)"
          >
            {{ item.label }}
          </span>
        </template>
      </UTree>
    </div>
  </UContextMenu>
</template>

<script lang="ts">
/** A row in any navigator section. Keys are absolute `/` paths, or `tab:<id>` for unsaved tabs. */
export interface ProseNavItem {
  key: string
  label: string
  icon?: string
  trailingIcon?: string
  disabled?: boolean
  /** `draft` is the inline name input for a new doc or folder. */
  kind: 'file' | 'dir' | 'placeholder' | 'tab' | 'draft'
  /** Absolute path of a file or folder; for a placeholder, the folder it stands in. */
  path?: string
  ref?: ProseRef
  tabId?: string
  tooltip?: string
  children?: ProseNavItem[]
}

export type ProseDropZone = 'before' | 'after' | 'into'

export interface ProseNavMove {
  source: ProseNavItem
  target: ProseNavItem
  zone: ProseDropZone
}

const PROSE_ENTRY_MIME = 'application/x-kleron-prose-entry'

/** The row being dragged. Module-wide, so a drag can cross from one section's tree to another's. */
let dragging: ProseNavItem | null = null
</script>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { ProseRef } from '@shared/prose'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { setPillDragImage } from '@renderer/utils/dragImage'
import { useProseContext, type ProseContextTarget } from '@renderer/composables/useProseContext'

const props = defineProps<{
  items: ProseNavItem[]
  activeKey: string | null
  expanded?: string[]
  contextItems?: (item: ProseNavItem) => ContextMenuItem[][]
  /** Key of the row showing the `edit` slot in place of its label. */
  editingKey?: string | null
  /** Accept dropped entries (pinned folder trees only). */
  droppable?: boolean
}>()

const emit = defineEmits<{
  open: [item: ProseNavItem]
  'update:expanded': [keys: string[]]
  move: [move: ProseNavMove]
}>()

const proseContext = useProseContext()

// A line above or below the row for a reorder, a tint for a drop into a folder.
const DROP_INDICATOR = [
  'data-[drop=before]:shadow-[inset_0_2px_0_0_var(--ui-primary)]',
  'data-[drop=after]:shadow-[inset_0_-2px_0_0_var(--ui-primary)]',
  'data-[drop=into]:before:bg-primary/15'
].join(' ')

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
  if (item.kind === 'file' || item.kind === 'tab') emit('open', item)
}

// One menu for the whole tree, filled from whichever row was right-clicked.
const target = ref<ProseNavItem | null>(null)
const menuItems = computed(() =>
  target.value && props.contextItems ? props.contextItems(target.value) : []
)

function rowOf(e: Event): { row: HTMLElement; item: ProseNavItem } | null {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-slot="link"]')
  const key = row?.querySelector<HTMLElement>('[data-prose-key]')?.dataset.proseKey
  const item = key ? find(props.items, key) : undefined
  return row && item ? { row, item } : null
}

function onContextMenu(e: MouseEvent): void {
  target.value = rowOf(e)?.item ?? null
}

// Reka hands focus back to the right-clicked row once the menu has animated
// shut, which is after an inline name input (Rename, New Doc) has focused
// itself. Its blur then commits and closes it. Leave focus where the action put it.
function onCloseAutoFocus(e: Event): void {
  if (props.editingKey) e.preventDefault()
}

// ── Drag and drop (WS27-6) ──────────────────────────────────────────────────
// Native drag events on the rows: reorder within a folder, or move into
// another folder or pin. The navigator decides what a drop means.

function draggableItem(item: ProseNavItem): boolean {
  return (item.kind === 'file' || item.kind === 'dir') && !!item.ref && !!item.path
}

// Rows also drag onto the chat as context cards (WS27-9): a copy there, a move here.
function contextTarget(item: ProseNavItem): ProseContextTarget | null {
  if (!draggableItem(item)) return null
  const kind = item.kind === 'dir' ? 'dir' : 'file'
  return { kind, path: item.path!, ref: item.ref!, label: item.label }
}

function onPointerDown(item: ProseNavItem): void {
  const target = contextTarget(item)
  if (target) proseContext.prefetch(target)
}

function onDragStart(e: DragEvent, item: ProseNavItem): void {
  const target = contextTarget(item)
  if (!e.dataTransfer || !target) return
  dragging = item
  e.dataTransfer.effectAllowed = 'copyMove'
  e.dataTransfer.setData(PROSE_ENTRY_MIME, item.key)
  e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(proseContext.dragCard(target)))
  e.dataTransfer.setData('text/plain', item.path!)
  setPillDragImage(e.dataTransfer, item.label, { tone: 'neutral', offsetX: 0, offsetY: 0 })
}

function onDragEnd(e: DragEvent, item: ProseNavItem): void {
  dragging = null
  mark(null)
  const target = contextTarget(item)
  if (target) proseContext.dragEnded(target, e.dataTransfer?.dropEffect ?? 'none')
}

let marked: HTMLElement | null = null

function mark(row: HTMLElement | null, zone?: ProseDropZone): void {
  if (marked && marked !== row) delete marked.dataset.drop
  marked = row
  if (row && zone) row.dataset.drop = zone
}

function dropAt(
  e: DragEvent
): { row: HTMLElement; target: ProseNavItem; zone: ProseDropZone } | null {
  const source = dragging
  if (!props.droppable || !source?.path) return null
  const hit = rowOf(e)
  if (!hit || !hit.item.ref || hit.item.key === source.key) return null
  const { row, item } = hit
  if (!item.path) return null
  if (item.kind !== 'file' && item.kind !== 'dir' && item.kind !== 'placeholder') return null
  // A folder can't go inside itself.
  if (source.kind === 'dir' && item.path.startsWith(`${source.path}/`)) return null

  const box = row.getBoundingClientRect()
  const y = (e.clientY - box.top) / box.height
  let zone: ProseDropZone
  if (item.kind === 'placeholder') zone = 'into'
  else if (item.kind === 'dir') zone = y < 0.25 ? 'before' : y > 0.75 ? 'after' : 'into'
  else zone = y < 0.5 ? 'before' : 'after'
  return { row, target: item, zone }
}

function onDragOver(e: DragEvent): void {
  const at = dropAt(e)
  if (!at) {
    mark(null)
    return
  }
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  mark(at.row, at.zone)
}

function onDragLeave(e: DragEvent): void {
  if (!(e.currentTarget as Node).contains(e.relatedTarget as Node | null)) mark(null)
}

function onDrop(e: DragEvent): void {
  const at = dropAt(e)
  const source = dragging
  mark(null)
  if (!at || !source) return
  e.preventDefault()
  dragging = null
  emit('move', { source, target: at.target, zone: at.zone })
}
</script>
