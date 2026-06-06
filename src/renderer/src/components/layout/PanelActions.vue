<template>
  <DockviewProviders>
    <div
      v-if="!isChatGroup"
      class="flex items-center h-full gap-0.5 px-1"
    >
      <template v-if="isEdgeGroup">
        <!-- Edge groups: single dropdown to avoid overflow -->
        <UDropdownMenu
          :items="edgeMenuItems"
          size="sm"
          :modal="false"
          :content="{ align: 'end', side: 'top' }"
          :ui="{ content: 'min-w-36' }"
        >
          <UButton
            title="Panel actions"
            icon="i-lucide-ellipsis"
            size="xs"
            variant="ghost"
            :color="isSizeLocked ? 'primary' : 'secondary'"
            square
          />
        </UDropdownMenu>
      </template>
      <template v-else>
        <UButton
          :title="isSizeLocked ? 'Unlock panel size' : 'Lock panel size'"
          :icon="isSizeLocked ? 'i-lucide-lock' : 'i-lucide-unlock'"
          size="xs"
          variant="ghost"
          :color="isSizeLocked ? 'primary' : 'secondary'"
          square
          @click="toggleSizeLock"
        />
        <UButton
          :title="isMaximized ? 'Restore panel size' : 'Maximize panel'"
          :icon="isMaximized ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
          size="xs"
          variant="ghost"
          color="secondary"
          square
          @click="toggleMaximize"
        />
        <UDropdownMenu
          v-if="hasAddableItems"
          :items="menuItems"
          size="sm"
          :modal="false"
          :content="{ align: 'end' }"
          :ui="{ content: 'min-w-36' }"
        >
          <UButton
            title="Add panel"
            icon="i-lucide-plus"
            size="xs"
            variant="ghost"
            color="secondary"
            square
          />
        </UDropdownMenu>
      </template>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { PANEL_METADATA } from '@shared/panels'
import { useSettingsStore } from '@renderer/stores/settings'
import { useLayoutStore } from '@renderer/stores/layout'
import type { DynamicTimerConfig } from '@shared/wellbeing'
import DockviewProviders from '../panels/DockviewProviders.vue'

const props = defineProps<{
  params: {
    containerApi: { panels: Array<{ id: string }>; addPanel: Function }
    group: { id: string }
    activePanel?: { id: string; group: { id: string } }
  }
}>()

const settingsStore = useSettingsStore()

const isMaximized = ref(false)
const isSizeLocked = ref(false)
let lockedSize: { width: number; height: number } | null = null
let disposable: { dispose(): void } | null = null

onMounted(() => {
  const api = props.params?.containerApi as any
  if (api?.onDidMaximizedGroupChange) {
    isMaximized.value = api.hasMaximizedGroup?.() ?? false
    disposable = api.onDidMaximizedGroupChange(() => {
      isMaximized.value = api.hasMaximizedGroup?.() ?? false
    })
  }
})

onBeforeUnmount(() => {
  disposable?.dispose()
})

const isChatGroup = computed(() => {
  const api = props.params?.containerApi
  if (!api) return false
  const chatPanel = (api as any).getPanel?.('chat')
  return chatPanel && chatPanel.group?.id === props.params.group.id
})

const isEdgeGroup = computed(() => {
  const api = props.params?.containerApi as any
  if (!api?.groups) return false
  const group = (api.groups as Array<{ id: string; api: { location: { type: string } } }>).find(
    (g) => g.id === props.params.group.id
  )
  return group?.api?.location?.type === 'edge'
})

const closedPanels = computed(() => {
  const api = props.params?.containerApi
  if (!api) return []
  const openIds = new Set(api.panels.map((p) => p.id))
  return Object.values(PANEL_METADATA).filter((meta) => !openIds.has(meta.id) && meta.id !== 'chat')
})

const availableDynamicTimers = computed(() => {
  if (!settingsStore.get('wellbeing.enabled')) return []
  const timers = settingsStore.get('wellbeing.dynamicTimers') as Record<string, DynamicTimerConfig>
  const api = props.params?.containerApi
  const openIds = api ? new Set(api.panels.map((p) => p.id)) : new Set<string>()
  return Object.entries(timers)
    .filter(([, t]) => t.enabled)
    .filter(([id]) => !openIds.has(`timer-${id}`))
    .map(([id, t]) => ({ id, name: t.name }))
})

// Always addable: "New Terminal Panel" is offered from every group's + menu.
const hasAddableItems = computed(() => true)

const menuItems = computed<DropdownMenuItem[][]>(() => {
  const groups: DropdownMenuItem[][] = []
  if (closedPanels.value.length > 0) {
    groups.push(
      closedPanels.value.map((meta) => ({
        label: meta.title,
        icon: meta.icon,
        onSelect: () => addPanelSplit(meta.id)
      }))
    )
  }
  if (availableDynamicTimers.value.length > 0) {
    groups.push(
      availableDynamicTimers.value.map((t) => ({
        label: t.name,
        icon: 'i-lucide-timer',
        onSelect: () => addDynamicTimerPanel(t.id, t.name)
      }))
    )
  }
  groups.push([
    {
      label: 'New Terminal Panel',
      icon: 'i-lucide-terminal',
      onSelect: () => addTerminalPanel()
    }
  ])
  return groups
})

const edgeMenuItems = computed<DropdownMenuItem[][]>(() => {
  const groups: DropdownMenuItem[][] = []
  groups.push([
    {
      label: isSizeLocked.value ? 'Unlock Size' : 'Lock Size',
      icon: isSizeLocked.value ? 'i-lucide-lock' : 'i-lucide-unlock',
      onSelect: () => toggleSizeLock()
    }
  ])
  const addItems: DropdownMenuItem[] = []
  for (const meta of closedPanels.value) {
    addItems.push({ label: meta.title, icon: meta.icon, onSelect: () => addPanelSplit(meta.id) })
  }
  addItems.push({
    label: 'New Terminal Panel',
    icon: 'i-lucide-terminal',
    onSelect: () => addTerminalPanel()
  })
  groups.push(addItems)
  return groups
})

function toggleMaximize(): void {
  const api = props.params?.containerApi as any
  if (!api) return
  if (api.hasMaximizedGroup?.()) {
    api.exitMaximizedGroup()
  } else {
    const panel = props.params.activePanel
    if (panel) api.maximizeGroup(panel)
  }
}

function findEdgeGroupEl(): HTMLElement | null {
  const groupId = props.params.group.id
  return document.querySelector<HTMLElement>(`.dv-edge-group[data-testid*="${groupId}"]`)
}

function findAdjacentSash(edgeEl: HTMLElement): HTMLElement | null {
  const splitContainer = edgeEl.closest('.dv-split-view-container')
  if (!splitContainer) return null
  const views = Array.from(splitContainer.querySelectorAll<HTMLElement>(':scope > .dv-view'))
  const sashes = Array.from(
    splitContainer.querySelectorAll<HTMLElement>(':scope > .dv-sash-container > .dv-sash')
  )
  const viewIndex = views.findIndex((v) => v.contains(edgeEl))
  if (viewIndex < 0) return null
  return sashes[viewIndex === 0 ? 0 : viewIndex - 1] ?? null
}

function toggleSizeLock(): void {
  const api = props.params?.containerApi as any
  if (!api) return

  if (isEdgeGroup.value) {
    isSizeLocked.value = !isSizeLocked.value
    const edgeEl = findEdgeGroupEl()
    if (edgeEl) {
      const sash = findAdjacentSash(edgeEl)
      if (sash) sash.style.pointerEvents = isSizeLocked.value ? 'none' : ''
    }
    return
  }

  const group = (
    api.groups as Array<{
      id: string
      api: { setConstraints: Function; width: number; height: number }
    }>
  )?.find((g) => g.id === props.params.group.id)
  if (!group) return

  if (isSizeLocked.value) {
    isSizeLocked.value = false
    group.api.setConstraints({
      minimumWidth: undefined,
      maximumWidth: undefined,
      minimumHeight: undefined,
      maximumHeight: undefined
    })
    lockedSize = null
  } else {
    isSizeLocked.value = true
    lockedSize = { width: group.api.width, height: group.api.height }
    group.api.setConstraints({
      minimumWidth: lockedSize.width,
      maximumWidth: lockedSize.width,
      minimumHeight: lockedSize.height,
      maximumHeight: lockedSize.height
    })
  }
}

function addPanelSplit(panelId: string): void {
  const api = props.params?.containerApi as any
  if (!api) return
  const meta = PANEL_METADATA[panelId]
  if (!meta) return
  const activePanel = props.params.activePanel
  api.addPanel({
    id: panelId,
    component: panelId + 'Panel',
    title: meta.title,
    tabComponent: 'panelTab',
    ...(activePanel && {
      position: { referencePanel: activePanel.id, direction: 'within' }
    })
  })
}

function addTerminalPanel(): void {
  // Dock a new terminal panel near the active panel of this group.
  useLayoutStore().addTerminalGroupPanel({ referenceId: props.params.activePanel?.id })
}

function addDynamicTimerPanel(timerId: string, name: string): void {
  const api = props.params?.containerApi as any
  if (!api) return
  const panelId = `timer-${timerId}`
  const existing = (api.panels as Array<{ id: string }>).find((p) => p.id === panelId)
  if (existing) {
    ;(existing as any).focus?.()
    return
  }
  const activePanel = props.params.activePanel
  api.addPanel({
    id: panelId,
    component: 'dynamicTimerPanel',
    title: name,
    tabComponent: 'panelTab',
    params: { timerId },
    ...(activePanel && {
      position: { referencePanel: activePanel.id, direction: 'within' }
    })
  })
}
</script>
