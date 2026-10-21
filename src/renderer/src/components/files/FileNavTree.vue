<template>
  <UContextMenu
    :items="menuItems"
    :content="{ onCloseAutoFocus }"
  >
    <div
      :class="{ 'flex-1': fill }"
      @contextmenu.capture="onContextMenu"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <!-- Rows render as divs so the draggable label inside isn't nested in a button -->
      <UTree
        :items="treeItems"
        :get-key="(item: T) => item.key"
        :model-value="treeValue"
        :multiple="multiple"
        :expanded="expanded"
        :as="{ link: 'div' }"
        color="neutral"
        size="sm"
        :ui="{
          link: `group/row ${DROP_INDICATOR}`,
          linkLabel: $slots.trailing
            ? 'flex-1 min-w-0 flex items-center gap-1'
            : 'flex-1 min-w-0 truncate'
        }"
        @update:model-value="onUpdateValue"
        @update:expanded="(keys: string[]) => emit('update:expanded', keys)"
        @select="onSelect"
      >
        <template #item-label="{ item }">
          <slot
            v-if="item.key === editingKey"
            name="edit"
            :item="original(item)"
          />
          <template v-else>
            <span
              :data-file-key="item.key"
              :title="item.tooltip"
              :draggable="draggableItem(item)"
              class="block truncate"
              :class="{ 'flex-1 min-w-0': $slots.trailing }"
              @pointerdown="chatDrag?.prefetch?.(original(item))"
              @dragstart="onDragStart($event, original(item))"
              @dragend="onDragEnd($event, original(item))"
            >
              {{ item.label }}
            </span>
            <slot
              name="trailing"
              :item="original(item)"
            />
          </template>
        </template>
      </UTree>
    </div>
  </UContextMenu>
</template>

<script lang="ts">
import type { ContextCard } from '@shared/contextCards'

/** A row in a file tree. Keys are absolute `/` paths, or anything unique for non-file rows. */
export interface FileNavItem {
  key: string
  label: string
  icon?: string
  trailingIcon?: string
  disabled?: boolean
  /** `draft` is the inline name input for a new file or folder; `tab` is an open, possibly unsaved, doc. */
  kind: 'file' | 'dir' | 'placeholder' | 'tab' | 'draft'
  /** Absolute path of a file or folder; for a placeholder, the folder it stands in. */
  path?: string
  tabId?: string
  tooltip?: string
  children?: FileNavItem[]
}

export type FileNavDropZone = 'before' | 'after' | 'into'

export interface FileNavMove<T extends FileNavItem = FileNavItem> {
  source: T
  target: T
  zone: FileNavDropZone
}

/** Drag-to-chat: the context card a row drag carries, a copy there and a move here. */
export interface FileNavChatDrag<T extends FileNavItem = FileNavItem> {
  /** Warm up the card's content on pointer down, ahead of the drag. */
  prefetch?: (item: T) => void
  card: (item: T) => ContextCard | null
  ended?: (item: T, dropEffect: DataTransfer['dropEffect']) => void
}

export const FILE_ENTRY_MIME = 'application/x-kleron-file-entry'

/** The row being dragged. Module-wide, so a drag can cross from one tree to another. */
let dragging: FileNavItem | null = null
</script>

<script setup lang="ts" generic="T extends FileNavItem">
import { computed, ref } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { setPillDragImage } from '@renderer/utils/dragImage'

const props = defineProps<{
  items: T[]
  /** Highlighted row when not `multiple`; follows the caller's notion of active (e.g. the open tab). */
  activeKey?: string | null
  expanded?: string[]
  contextItems?: (item: T) => ContextMenuItem[][]
  /** Menu for a right-click on the tree's empty space, below the rows. */
  emptyContextItems?: ContextMenuItem[][]
  /** Grow to fill a flex column, so the empty space under the rows takes `emptyContextItems`. */
  fill?: boolean
  /** Key of the row showing the `edit` slot in place of its label. */
  editingKey?: string | null
  /** Drop zones a row accepts from another row's drag. None: the tree takes no drops. */
  dropZones?: FileNavDropZone[]
  /** Reka multi-select: rows select on click, and `modelValue` holds the selected keys. */
  multiple?: boolean
  modelValue?: string[]
  chatDrag?: FileNavChatDrag<T>
  /** Extra classes for a row (git colour, ignored dimming). */
  decorate?: (item: T) => string | undefined
}>()

const emit = defineEmits<{
  open: [item: T]
  'update:expanded': [keys: string[]]
  'update:modelValue': [keys: string[]]
  move: [move: FileNavMove<T>]
}>()

defineSlots<{
  edit?: (props: { item: T }) => unknown
  trailing?: (props: { item: T }) => unknown
}>()

// A line above or below the row for a reorder, a tint for a drop into a folder.
const DROP_INDICATOR = [
  'data-[drop=before]:shadow-[inset_0_2px_0_0_var(--ui-primary)]',
  'data-[drop=after]:shadow-[inset_0_-2px_0_0_var(--ui-primary)]',
  'data-[drop=into]:before:bg-primary/15'
].join(' ')

function find(items: T[], key: string): T | undefined {
  for (const item of items) {
    if (item.key === key) return item
    const hit = item.children && find(item.children as T[], key)
    if (hit) return hit
  }
  return undefined
}

// `decorate` rides on UTree's per-item `ui`, so rows render from decorated
// copies. Everything handed back to the caller is the caller's own item.
function decorateAll(items: T[]): T[] {
  return items.map((item) => {
    const link = props.decorate!(item)
    const children = item.children && decorateAll(item.children as T[])
    return { ...item, children, ...(link ? { ui: { link } } : {}) }
  })
}

const treeItems = computed(() => (props.decorate ? decorateAll(props.items) : props.items))

function original(item: T): T {
  return props.decorate ? (find(props.items, item.key) ?? item) : item
}

// Without `multiple`, highlighting follows the active key only: clicks never set selection.
const treeValue = computed(() => {
  if (props.multiple) {
    return (props.modelValue ?? [])
      .map((key) => find(treeItems.value, key))
      .filter((item): item is T => item !== undefined)
  }
  return props.activeKey ? find(treeItems.value, props.activeKey) : undefined
})

function onUpdateValue(value: T | T[] | undefined): void {
  if (!props.multiple || !Array.isArray(value)) return
  emit(
    'update:modelValue',
    value.map((item) => item.key)
  )
}

function onSelect(e: Event, item: T): void {
  if (!props.multiple) e.preventDefault()
  // A modifier click extends the selection rather than opening the row.
  const origin = (e as CustomEvent<{ originalEvent?: MouseEvent | KeyboardEvent }>).detail
    ?.originalEvent
  if (props.multiple && (origin?.ctrlKey || origin?.metaKey || origin?.shiftKey)) return
  if (item.kind === 'file' || item.kind === 'tab') emit('open', original(item))
}

// One menu for the whole tree, filled from whichever row was right-clicked.
const target = ref<T | null>(null)
const menuItems = computed(() => {
  if (!target.value) return props.emptyContextItems ?? []
  return props.contextItems ? props.contextItems(target.value) : []
})

function rowOf(e: Event): { row: HTMLElement; item: T } | null {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-slot="link"]')
  const key = row?.querySelector<HTMLElement>('[data-file-key]')?.dataset.fileKey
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
// another folder. The caller decides what a drop means.

function draggableItem(item: FileNavItem): boolean {
  return (item.kind === 'file' || item.kind === 'dir') && !!item.path
}

function onDragStart(e: DragEvent, item: T): void {
  if (!e.dataTransfer || !draggableItem(item)) return
  dragging = item
  e.dataTransfer.effectAllowed = 'copyMove'
  e.dataTransfer.setData(FILE_ENTRY_MIME, item.key)
  const card = props.chatDrag?.card(item)
  if (card) e.dataTransfer.setData(CONTEXT_CARD_MIME, JSON.stringify(card))
  e.dataTransfer.setData('text/plain', item.path!)
  setPillDragImage(e.dataTransfer, item.label, { tone: 'neutral', offsetX: 0, offsetY: 0 })
}

function onDragEnd(e: DragEvent, item: T): void {
  dragging = null
  mark(null)
  if (draggableItem(item)) props.chatDrag?.ended?.(item, e.dataTransfer?.dropEffect ?? 'none')
}

let marked: HTMLElement | null = null

function mark(row: HTMLElement | null, zone?: FileNavDropZone): void {
  if (marked && marked !== row) delete marked.dataset.drop
  marked = row
  if (row && zone) row.dataset.drop = zone
}

/** The zone under the pointer, `y` being 0–1 down the row, limited to `dropZones`. */
function zoneAt(item: T, y: number): FileNavDropZone | null {
  const zones = props.dropZones ?? []
  const can = (zone: FileNavDropZone): boolean => zones.includes(zone)
  if (item.kind === 'placeholder') return can('into') ? 'into' : null
  if (item.kind === 'dir') {
    if (can('before') && y < 0.25) return 'before'
    if (can('after') && y > 0.75) return 'after'
    if (can('into')) return 'into'
  }
  if (can('before') && (y < 0.5 || !can('after'))) return 'before'
  if (can('after')) return 'after'
  return null
}

function dropAt(e: DragEvent): { row: HTMLElement; target: T; zone: FileNavDropZone } | null {
  const source = dragging
  if (!props.dropZones?.length || !source?.path) return null
  const hit = rowOf(e)
  if (!hit || hit.item.key === source.key) return null
  const { row, item } = hit
  if (!item.path) return null
  if (item.kind !== 'file' && item.kind !== 'dir' && item.kind !== 'placeholder') return null
  // A folder can't go inside itself.
  if (source.kind === 'dir' && item.path.startsWith(`${source.path}/`)) return null

  const box = row.getBoundingClientRect()
  const zone = zoneAt(item, (e.clientY - box.top) / box.height)
  return zone ? { row, target: item, zone } : null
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
  const source = dragging as T | null
  mark(null)
  if (!at || !source) return
  e.preventDefault()
  dragging = null
  emit('move', { source, target: at.target, zone: at.zone })
}
</script>
