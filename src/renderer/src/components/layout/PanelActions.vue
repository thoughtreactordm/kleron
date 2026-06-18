<template>
  <DockviewProviders>
    <div
      v-if="!isChatGroup"
      class="flex items-center h-full gap-0.5 px-1"
    >
      <template v-if="!isEdgeGroup">
        <UTooltip :text="isSizeLocked ? 'Unlock panel size' : 'Lock panel size'">
          <UButton
            :icon="isSizeLocked ? 'i-lucide-lock' : 'i-lucide-unlock'"
            size="xs"
            variant="ghost"
            :color="isSizeLocked ? 'primary' : 'secondary'"
            square
            @click="toggleSizeLock"
          />
        </UTooltip>
        <UTooltip :text="isMaximized ? 'Restore panel size' : 'Maximize panel'">
          <UButton
            :icon="isMaximized ? 'i-lucide-minimize-2' : 'i-lucide-maximize-2'"
            size="xs"
            variant="ghost"
            color="secondary"
            square
            @click="toggleMaximize"
          />
        </UTooltip>
      </template>
      <UDropdownMenu
        v-if="hasAddableItems"
        :items="menuItems"
        size="sm"
        :modal="false"
        :content="{ align: 'end', side: isEdgeGroup ? 'top' : 'bottom' }"
        :ui="{ content: 'min-w-36' }"
      >
        <UTooltip text="Add panel">
          <UButton
            icon="i-lucide-plus"
            size="xs"
            variant="ghost"
            color="secondary"
            square
          />
        </UTooltip>
      </UDropdownMenu>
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

// Minimal structural view of the Dockview container API surface this
// component touches. Dockview types it loosely through the action-component
// params, so we narrow to just the members used here.
interface ContainerGroupApi {
  location?: { type: string }
  setConstraints?: (constraints: Record<string, number>) => void
  width: number
  height: number
}
interface ContainerApi {
  panels: Array<{ id: string; focus?: () => void }>
  addPanel: (options: Record<string, unknown>) => void
  groups?: Array<{ id: string; api: ContainerGroupApi }>
  getPanel?: (id: string) => { id: string; group?: { id: string } } | undefined
  hasMaximizedGroup?: () => boolean
  onDidMaximizedGroupChange?: (cb: () => void) => { dispose(): void }
  maximizeGroup?: (panel: unknown) => void
  exitMaximizedGroup?: () => void
}

const props = defineProps<{
  params: {
    containerApi: ContainerApi
    group: { id: string }
    activePanel?: { id: string; group: { id: string } }
  }
}>()

const settingsStore = useSettingsStore()

const isMaximized = ref(false)
const isSizeLocked = ref(false)
let disposable: { dispose(): void } | null = null

onMounted(() => {
  const api = props.params?.containerApi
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
  const chatPanel = api.getPanel?.('chat')
  return chatPanel && chatPanel.group?.id === props.params.group.id
})

const isEdgeGroup = computed(() => {
  const api = props.params?.containerApi
  if (!api?.groups) return false
  const group = api.groups.find((g) => g.id === props.params.group.id)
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

const multiInstancePanels = computed(() =>
  Object.values(PANEL_METADATA).filter((m) => m.multiInstance)
)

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
  groups.push(
    multiInstancePanels.value.map((meta) => ({
      label: `New ${meta.title} Panel`,
      icon: meta.icon,
      onSelect: () => addInstancePanelHere(meta.id)
    }))
  )
  return groups
})

function toggleMaximize(): void {
  const api = props.params?.containerApi
  if (!api) return
  if (api.hasMaximizedGroup?.()) {
    api.exitMaximizedGroup?.()
  } else {
    const panel = props.params.activePanel
    if (panel) api.maximizeGroup?.(panel)
  }
}

function toggleSizeLock(): void {
  const api = props.params?.containerApi
  if (!api) return
  const group = api.groups?.find((g) => g.id === props.params.group.id)
  if (!group?.api.setConstraints) return

  if (isSizeLocked.value) {
    isSizeLocked.value = false
    group.api.setConstraints({
      minimumWidth: 0,
      maximumWidth: Number.POSITIVE_INFINITY,
      minimumHeight: 0,
      maximumHeight: Number.POSITIVE_INFINITY
    })
  } else {
    isSizeLocked.value = true
    group.api.setConstraints({
      minimumWidth: group.api.width,
      maximumWidth: group.api.width,
      minimumHeight: group.api.height,
      maximumHeight: group.api.height
    })
  }
}

function addPanelSplit(panelId: string): void {
  const api = props.params?.containerApi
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

function addInstancePanelHere(baseId: string): void {
  const layout = useLayoutStore()
  if (baseId === 'terminal') {
    layout.addTerminalGroupPanel({ referenceId: props.params.activePanel?.id })
  } else {
    layout.addInstancePanel(baseId, { referenceId: props.params.activePanel?.id })
  }
}

function addDynamicTimerPanel(timerId: string, name: string): void {
  const api = props.params?.containerApi
  if (!api) return
  const panelId = `timer-${timerId}`
  const existing = api.panels.find((p) => p.id === panelId)
  if (existing) {
    existing.focus?.()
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
