<template>
  <UContextMenu
    :items="menuItems"
    :content="{ onCloseAutoFocus }"
  >
    <div
      ref="rootEl"
      :class="[{ 'flex-1': fill }, 'rounded-md data-[drop=into]:bg-primary/5']"
      v-bind="rowAuxOpen"
      @contextmenu.capture="onContextMenu"
      @keydown="onKeydown"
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
        @toggle="onToggle"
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
              <template v-if="highlight">
                <template
                  v-for="(part, i) in labelParts(item.label)"
                  :key="i"
                >
                  <mark
                    v-if="part.hit"
                    class="bg-warning/25 text-highlighted rounded-sm"
                    >{{ part.text }}</mark
                  >
                  <template v-else>{{ part.text }}</template>
                </template>
              </template>
              <template v-else>{{ item.label }}</template>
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

/** How a row was opened: a click, or Enter / Space on the focused row. */
export type FileNavOpenVia = 'pointer' | 'enter' | 'space'

export const FILE_ENTRY_MIME = 'application/x-kleron-file-entry'

/** The row being dragged. Module-wide, so a drag can cross from one tree to another. */
let dragging: FileNavItem | null = null

/** Where a Shift range starts. Module-wide, like `modelValue` can be across trees. */
let anchorKey: string | null = null

/** The last dragover hit a target `canDrop` refused; the drag ending there reports it. */
let blockedOver = false

/** The row being dragged out of any file tree, for drop targets outside one (a root header). */
export function fileNavDragSource(): FileNavItem | null {
  return dragging
}

/** An OS file drop onto a tree row (or the tree's root), for the caller to copy in. */
export interface FileNavFileDrop<T extends FileNavItem = FileNavItem> {
  files: File[]
  target: T
}
</script>

<script setup lang="ts" generic="T extends FileNavItem">
import { computed, ref } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { CONTEXT_CARD_MIME } from '@shared/contextCards'
import { setPillDragImage } from '@renderer/utils/dragImage'
import { delegatedAuxOpen, type OpenIntent } from '@renderer/utils/auxOpen'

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
  /**
   * Multi-select: a click selects the row, Ctrl/Cmd+click toggles it, Shift+click
   * and Shift+arrows extend from the last plain or toggled row, Ctrl/Cmd+A takes
   * every visible row. `modelValue` may hold keys from other trees; they're kept.
   */
  multiple?: boolean
  modelValue?: string[]
  chatDrag?: FileNavChatDrag<T>
  /** Extra classes for a row (git colour, ignored dimming). */
  decorate?: (item: T) => string | undefined
  /** Refuse a row drop (no-drop cursor); the drag ending refused emits `drop-blocked`. */
  canDrop?: (source: FileNavItem, target: T) => boolean
  /** Where a drop on the empty space under the rows lands, as an `into`. */
  rootItem?: T
  /** Take files dragged in from the OS, as `drop-files`. */
  acceptFiles?: boolean
  /** Expand a collapsed folder held under a drag for a moment. */
  hoverExpand?: boolean
  /** Text to mark in each label, case-insensitively (a name filter's query). */
  highlight?: string
}>()

const emit = defineEmits<{
  open: [item: T, via: FileNavOpenVia]
  /** Middle-click on a file or tab row (Q5): reuse a panel, or a new one with Shift. */
  'open-aux': [item: T, intent: OpenIntent]
  'update:expanded': [keys: string[]]
  'update:modelValue': [keys: string[]]
  move: [move: FileNavMove<T>]
  'drop-blocked': [source: T]
  'drop-files': [drop: FileNavFileDrop<T>]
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

/** A label split around every case-insensitive occurrence of `highlight`. */
function labelParts(label: string): { text: string; hit: boolean }[] {
  const needle = props.highlight?.toLowerCase()
  if (!needle) return [{ text: label, hit: false }]
  const parts: { text: string; hit: boolean }[] = []
  const hay = label.toLowerCase()
  let from = 0
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, from)) {
    if (at > from) parts.push({ text: label.slice(from, at), hit: false })
    parts.push({ text: label.slice(at, at + needle.length), hit: true })
    from = at + needle.length
  }
  if (from < label.length) parts.push({ text: label.slice(from), hit: false })
  return parts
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

/** Every item by key, at any depth: rows look their item up once per render. */
function indexByKey(items: T[], into = new Map<string, T>()): Map<string, T> {
  for (const item of items) {
    if (!into.has(item.key)) into.set(item.key, item)
    if (item.children) indexByKey(item.children as T[], into)
  }
  return into
}

const itemByKey = computed(() => indexByKey(props.items))
const treeByKey = computed(() => (props.decorate ? indexByKey(treeItems.value) : itemByKey.value))

function original(item: T): T {
  return props.decorate ? (itemByKey.value.get(item.key) ?? item) : item
}

// Without `multiple`, highlighting follows the active key only: clicks never set selection.
const treeValue = computed(() => {
  if (props.multiple) {
    return (props.modelValue ?? [])
      .map((key) => treeByKey.value.get(key))
      .filter((item): item is T => item !== undefined)
  }
  return props.activeKey ? treeByKey.value.get(props.activeKey) : undefined
})

function onUpdateValue(value: T | T[] | undefined): void {
  if (!props.multiple || !Array.isArray(value)) return
  emit(
    'update:modelValue',
    value.map((item) => item.key)
  )
}

type TreeEvent = CustomEvent<{ originalEvent?: MouseEvent | KeyboardEvent }>

function selectable(item: FileNavItem): boolean {
  return !item.disabled && item.kind !== 'placeholder' && item.kind !== 'draft'
}

/** Selectable keys in display order: top level, then the children of expanded rows. */
function visibleKeys(): string[] {
  const open = new Set(props.expanded ?? [])
  const keys: string[] = []
  const walk = (items: FileNavItem[]): void => {
    for (const item of items) {
      if (selectable(item)) keys.push(item.key)
      if (item.children && open.has(item.key)) walk(item.children)
    }
  }
  walk(props.items)
  return keys
}

function nextSelection(key: string, mode: 'replace' | 'toggle' | 'range'): string[] {
  const current = props.modelValue ?? []
  if (mode === 'range' && anchorKey) {
    const order = visibleKeys()
    const from = order.indexOf(anchorKey)
    const to = order.indexOf(key)
    if (from !== -1 && to !== -1) return order.slice(Math.min(from, to), Math.max(from, to) + 1)
  }
  anchorKey = key
  if (mode === 'toggle') {
    return current.includes(key) ? current.filter((k) => k !== key) : [...current, key]
  }
  return [key]
}

// Selection is ours, not Reka's: its multiple mode either always toggles or
// always replaces, and Ctrl/Shift clicks need both.
function onSelect(e: Event, item: T): void {
  e.preventDefault()
  const origin = (e as TreeEvent).detail?.originalEvent
  if (props.multiple && selectable(item)) {
    const toggle = !!(origin?.ctrlKey || origin?.metaKey)
    const range = !!origin?.shiftKey
    emit(
      'update:modelValue',
      nextSelection(item.key, toggle ? 'toggle' : range ? 'range' : 'replace')
    )
    // A modifier click extends the selection rather than opening the row.
    if (toggle || range) return
  }
  if (item.kind !== 'file' && item.kind !== 'tab') return
  const via: FileNavOpenVia =
    origin instanceof KeyboardEvent ? (origin.key === 'Enter' ? 'enter' : 'space') : 'pointer'
  emit('open', original(item), via)
}

/** The openable row under a middle-click, looked up from its label's `data-file-key`. */
function openableRowAt(el: HTMLElement): T | null {
  const row = el.closest<HTMLElement>('[data-slot="link"]')
  const key = row?.querySelector<HTMLElement>('[data-file-key]')?.dataset.fileKey
  const item = key ? itemByKey.value.get(key) : undefined
  return item && (item.kind === 'file' || item.kind === 'tab') && !item.disabled ? item : null
}

const rowAuxOpen = delegatedAuxOpen(openableRowAt, (item, intent) => emit('open-aux', item, intent))

// A modifier click on a folder selects it without expanding or collapsing it.
function onToggle(e: Event): void {
  if (!props.multiple) return
  const origin = (e as TreeEvent).detail?.originalEvent
  if (origin instanceof MouseEvent && (origin.ctrlKey || origin.metaKey || origin.shiftKey)) {
    e.preventDefault()
  }
}

const rootEl = ref<HTMLElement | null>(null)

/** The row holding keyboard focus, if it's in this tree. */
function focusedKey(): string | null {
  const active = document.activeElement as HTMLElement | null
  if (!active || !rootEl.value?.contains(active)) return null
  return active.querySelector<HTMLElement>('[data-file-key]')?.dataset.fileKey ?? null
}

function onKeydown(e: KeyboardEvent): void {
  if (!props.multiple) return
  const tag = (e.target as HTMLElement).tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement).isContentEditable) return
  if (e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    // Reka moves focus first; extend the range to wherever it landed.
    setTimeout(() => {
      const key = focusedKey()
      if (key) emit('update:modelValue', nextSelection(key, 'range'))
    })
  } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'a') {
    e.preventDefault()
    emit('update:modelValue', visibleKeys())
  }
}

defineExpose({ focusedKey })

// One menu for the whole tree, filled from whichever row was right-clicked.
const target = ref<T | null>(null)
const menuItems = computed(() => {
  if (!target.value) return props.emptyContextItems ?? []
  return props.contextItems ? props.contextItems(target.value) : []
})

function rowOf(e: Event): { row: HTMLElement; item: T } | null {
  const row = (e.target as HTMLElement).closest<HTMLElement>('[data-slot="link"]')
  const key = row?.querySelector<HTMLElement>('[data-file-key]')?.dataset.fileKey
  const item = key ? itemByKey.value.get(key) : undefined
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
  const blocked = blockedOver && (e.dataTransfer?.dropEffect ?? 'none') === 'none'
  blockedOver = false
  dragging = null
  mark(null)
  disarmHoverExpand()
  if (draggableItem(item)) props.chatDrag?.ended?.(item, e.dataTransfer?.dropEffect ?? 'none')
  if (blocked) emit('drop-blocked', item)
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
  // Without reorder zones, a file stands in for its folder.
  if (item.kind === 'file' && can('into') && !can('before') && !can('after')) return 'into'
  if (can('before') && (y < 0.5 || !can('after'))) return 'before'
  if (can('after')) return 'after'
  return null
}

interface DropHit {
  row: HTMLElement
  target: T
  zone: FileNavDropZone
}

/** The drop target under the pointer for `source` (null: an OS file drag). */
function hitAt(e: DragEvent, source: FileNavItem | null): DropHit | null {
  const hit = rowOf(e)
  if (!hit) {
    if (!props.rootItem || !rootEl.value) return null
    if (source && source.key === props.rootItem.key) return null
    return { row: rootEl.value, target: props.rootItem, zone: 'into' }
  }
  const { row, item } = hit
  if (source && hit.item.key === source.key) return null
  if (!item.path) return null
  if (item.kind !== 'file' && item.kind !== 'dir' && item.kind !== 'placeholder') return null
  // A folder can't go inside itself.
  if (source?.kind === 'dir' && item.path.startsWith(`${source.path}/`)) return null

  const box = row.getBoundingClientRect()
  const zone = zoneAt(item, (e.clientY - box.top) / box.height)
  return zone ? { row, target: item, zone } : null
}

/** Files dragged in from outside the app, rather than a row. */
function isFileDrag(e: DragEvent): boolean {
  return !dragging && !!e.dataTransfer?.types.includes('Files')
}

function fileDropAt(e: DragEvent): DropHit | null {
  if (!props.acceptFiles) return null
  const at = hitAt(e, null)
  return at?.zone === 'into' ? at : null
}

let hoverTimer: ReturnType<typeof setTimeout> | null = null
let hoverKey: string | null = null

function disarmHoverExpand(): void {
  if (hoverTimer) clearTimeout(hoverTimer)
  hoverTimer = null
  hoverKey = null
}

function armHoverExpand(target: T): void {
  const expanded = props.expanded ?? []
  const closedFolder = target.kind === 'dir' && !!target.children && !expanded.includes(target.key)
  if (!props.hoverExpand || !closedFolder) {
    disarmHoverExpand()
    return
  }
  if (hoverKey === target.key) return
  disarmHoverExpand()
  hoverKey = target.key
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    const now = props.expanded ?? []
    if (!now.includes(target.key)) emit('update:expanded', [...now, target.key])
  }, 600)
}

function onDragOver(e: DragEvent): void {
  if (isFileDrag(e)) {
    const at = fileDropAt(e)
    if (!at) {
      mark(null)
      disarmHoverExpand()
      return
    }
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    mark(at.row, 'into')
    armHoverExpand(at.target)
    return
  }
  const source = dragging
  const at = props.dropZones?.length && source?.path ? hitAt(e, source) : null
  if (!at || !source) {
    mark(null)
    disarmHoverExpand()
    return
  }
  e.preventDefault()
  if (props.canDrop && !props.canDrop(source, at.target)) {
    blockedOver = true
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
    mark(null)
    disarmHoverExpand()
    return
  }
  blockedOver = false
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  mark(at.row, at.zone)
  armHoverExpand(at.target)
}

function onDragLeave(e: DragEvent): void {
  if ((e.currentTarget as Node).contains(e.relatedTarget as Node | null)) return
  mark(null)
  disarmHoverExpand()
  blockedOver = false
}

function onDrop(e: DragEvent): void {
  disarmHoverExpand()
  if (isFileDrag(e)) {
    const at = fileDropAt(e)
    mark(null)
    if (!at) return
    e.preventDefault()
    const files = [...(e.dataTransfer?.files ?? [])]
    if (files.length > 0) emit('drop-files', { files, target: at.target })
    return
  }
  const source = dragging as T | null
  const at = props.dropZones?.length && source?.path ? hitAt(e, source) : null
  mark(null)
  if (!at || !source) return
  if (props.canDrop && !props.canDrop(source, at.target)) return
  e.preventDefault()
  dragging = null
  emit('move', { source, target: at.target, zone: at.zone })
}
</script>
