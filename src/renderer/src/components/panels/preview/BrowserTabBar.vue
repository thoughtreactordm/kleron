<template>
  <div
    class="flex shrink-0 items-stretch border-b border-default bg-elevated dark:bg-neutral-950/40 overflow-x-auto"
    data-testid="browser-tab-bar"
    @dragover="onStripDragOver"
    @drop="onStripDrop"
  >
    <UTabs
      :items="tabItems"
      :model-value="activeTabId ?? undefined"
      :content="false"
      activation-mode="manual"
      color="neutral"
      variant="link"
      size="xs"
      class="min-w-0"
      :ui="PANEL_TABS_UI_IN_STRIP"
      @update:model-value="(v: string | number) => emit('select', String(v))"
      @keydown.delete="onDeleteKey"
    >
      <template #leading="{ item }">
        <UContextMenu :items="contextMenuItems(String(item.value))">
          <span
            draggable="true"
            class="flex items-center gap-1.5 min-w-0 select-none"
            :class="[
              tabOf(item.value)?.state === 'hibernated' ? 'opacity-60' : '',
              dropClass(String(item.value))
            ]"
            :data-testid="`browser-tab-${String(item.value)}`"
            @mousedown.middle.prevent="emit('close', String(item.value))"
            @dragstart="(e) => onDragStart(e, String(item.value))"
            @dragover="(e) => onTabDragOver(e, String(item.value))"
            @dragleave="onTabDragLeave(String(item.value))"
            @drop="(e) => onTabDrop(e, String(item.value))"
            @dragend="resetDrag"
          >
            <img
              v-if="
                tabOf(item.value)?.faviconUrl && !brokenFavicons.has(tabOf(item.value)!.faviconUrl!)
              "
              :src="tabOf(item.value)!.faviconUrl"
              class="size-3.5 shrink-0 rounded-xs"
              alt=""
              @error="markFaviconBroken(tabOf(item.value)!.faviconUrl!)"
            />
            <UIcon
              v-else
              name="i-lucide-globe"
              class="size-3.5 shrink-0 opacity-70"
            />
            <span class="truncate">{{ tabOf(item.value)?.title || 'New Tab' }}</span>
            <UTooltip
              v-if="tabOf(item.value)?.state === 'hibernated'"
              text="Hibernated to save memory — click to restore"
            >
              <UIcon
                name="i-lucide-moon"
                class="size-3 shrink-0 text-muted"
              />
            </UTooltip>
          </span>
        </UContextMenu>
      </template>

      <template #trailing="{ item }">
        <TabCloseGlyph @close="emit('close', String(item.value))" />
      </template>
    </UTabs>

    <UTooltip text="New Tab">
      <UButton
        icon="i-lucide-plus"
        size="xs"
        color="neutral"
        variant="ghost"
        class="self-center ml-0.5 shrink-0"
        aria-label="New Browser Tab"
        data-testid="browser-new-tab-btn"
        @click="emit('new')"
      />
    </UTooltip>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ContextMenuItem, TabsItem } from '@nuxt/ui'
import type { BrowserTab } from '@shared/preview/preview'
import { PANEL_TABS_UI_IN_STRIP, tabIdFromTrigger } from '../_shared/panelTabs'
import TabCloseGlyph from '../_shared/TabCloseGlyph.vue'

const BROWSER_TAB_MIME = 'application/x-kleron-browser-tab'

const props = defineProps<{
  tabs: BrowserTab[]
  activeTabId: string | null
}>()

const emit = defineEmits<{
  select: [tabId: string]
  close: [tabId: string]
  closeOthers: [tabId: string]
  new: []
  reorder: [tabId: string, toIndex: number]
}>()

const brokenFavicons = ref<Set<string>>(new Set())
const draggingTabId = ref<string | null>(null)
const dropTargetTabId = ref<string | null>(null)
const dropSide = ref<'before' | 'after'>('before')

const tabItems = computed<TabsItem[]>(() => props.tabs.map((tab) => ({ value: tab.id, label: '' })))

function tabOf(id: string | number | undefined): BrowserTab | undefined {
  return props.tabs.find((t) => t.id === String(id))
}

function markFaviconBroken(url: string): void {
  if (brokenFavicons.value.has(url)) return
  const next = new Set(brokenFavicons.value)
  next.add(url)
  brokenFavicons.value = next
}

function onDeleteKey(e: KeyboardEvent): void {
  const id = tabIdFromTrigger(
    e.target,
    props.tabs.map((t) => t.id)
  )
  if (!id) return
  e.preventDefault()
  emit('close', id)
}

function contextMenuItems(tabId: string): ContextMenuItem[][] {
  const idx = props.tabs.findIndex((t) => t.id === tabId)
  const items: ContextMenuItem[] = [
    {
      label: 'Close Tab',
      icon: 'i-lucide-x',
      onSelect: () => emit('close', tabId)
    }
  ]
  if (props.tabs.length > 1) {
    items.push({
      label: 'Close Other Tabs',
      icon: 'i-lucide-copy-x',
      onSelect: () => emit('closeOthers', tabId)
    })
  }
  const moveItems: ContextMenuItem[] = []
  if (idx > 0) {
    moveItems.push({
      label: 'Move Left',
      icon: 'i-lucide-arrow-left',
      onSelect: () => emit('reorder', tabId, idx - 1)
    })
  }
  if (idx !== -1 && idx < props.tabs.length - 1) {
    moveItems.push({
      label: 'Move Right',
      icon: 'i-lucide-arrow-right',
      onSelect: () => emit('reorder', tabId, idx + 1)
    })
  }
  return moveItems.length > 0 ? [items, moveItems] : [items]
}

function isBrowserTabDrag(e: DragEvent): boolean {
  return Boolean(draggingTabId.value) || Boolean(e.dataTransfer?.types.includes(BROWSER_TAB_MIME))
}

function onDragStart(e: DragEvent, tabId: string): void {
  draggingTabId.value = tabId
  e.dataTransfer?.setData(BROWSER_TAB_MIME, tabId)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}

function onTabDragOver(e: DragEvent, targetTabId: string): void {
  if (!isBrowserTabDrag(e)) return
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
  if (draggingTabId.value === targetTabId) {
    dropTargetTabId.value = null
    return
  }
  const el = e.currentTarget as HTMLElement | null
  const rect = el?.getBoundingClientRect()
  dropSide.value = rect && e.clientX > rect.left + rect.width / 2 ? 'after' : 'before'
  dropTargetTabId.value = targetTabId
}

function onTabDragLeave(targetTabId: string): void {
  if (dropTargetTabId.value === targetTabId) {
    dropTargetTabId.value = null
  }
}

function onTabDrop(e: DragEvent, targetTabId: string): void {
  if (!isBrowserTabDrag(e)) return
  e.preventDefault()
  e.stopPropagation()
  const sourceId = e.dataTransfer?.getData(BROWSER_TAB_MIME) || draggingTabId.value
  const side = dropSide.value
  resetDrag()
  if (!sourceId || sourceId === targetTabId) return

  const fromIndex = props.tabs.findIndex((t) => t.id === sourceId)
  const targetIndex = props.tabs.findIndex((t) => t.id === targetTabId)
  if (fromIndex === -1 || targetIndex === -1) return

  let toIndex = side === 'after' ? targetIndex + 1 : targetIndex
  if (fromIndex < toIndex) toIndex -= 1
  if (fromIndex !== toIndex) {
    emit('reorder', sourceId, toIndex)
  }
}

function onStripDragOver(e: DragEvent): void {
  if (!isBrowserTabDrag(e)) return
  e.preventDefault()
  e.stopPropagation()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
}

function onStripDrop(e: DragEvent): void {
  if (!isBrowserTabDrag(e)) return
  e.preventDefault()
  e.stopPropagation()
  const sourceId = e.dataTransfer?.getData(BROWSER_TAB_MIME) || draggingTabId.value
  resetDrag()
  if (!sourceId || props.tabs.length < 2) return
  emit('reorder', sourceId, props.tabs.length - 1)
}

function dropClass(tabId: string): string {
  if (dropTargetTabId.value !== tabId) return ''
  return dropSide.value === 'before'
    ? 'border-l-2 border-primary pl-1'
    : 'border-r-2 border-primary pr-1'
}

function resetDrag(): void {
  draggingTabId.value = null
  dropTargetTabId.value = null
}
</script>
