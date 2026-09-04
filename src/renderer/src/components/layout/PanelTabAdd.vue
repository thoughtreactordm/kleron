<template>
  <DockviewProviders>
    <div
      v-if="!isChatGroup"
      class="flex items-center h-full px-0.5"
    >
      <UDropdownMenu
        :items="menuItems"
        size="sm"
        :modal="false"
        :content="{ align: 'start', side: isEdgeGroup ? 'top' : 'bottom' }"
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
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { PANEL_METADATA } from '@shared/panels'
import { useSettingsStore } from '@renderer/stores/settings'
import { useLayoutStore } from '@renderer/stores/layout'
import { useWidgetStore } from '@renderer/stores/widgets'
import { widgetHasPanelSurface } from '@shared/widgets'
import { widgetPanelId } from '@shared/panelId'
import type { DynamicTimerConfig } from '@shared/wellbeing'
import DockviewProviders from '../panels/DockviewProviders.vue'
import { useChatStore } from '@renderer/stores/chat'

interface ContainerGroupApi {
  location?: { type: string }
}
interface ContainerApi {
  panels: Array<{ id: string; focus?: () => void }>
  addPanel: (options: Record<string, unknown>) => void
  groups?: Array<{ id: string; api: ContainerGroupApi }>
  getPanel?: (id: string) => { id: string; group?: { id: string } } | undefined
}

const props = defineProps<{
  params: {
    containerApi: ContainerApi
    group: { id: string }
    activePanel?: { id: string; group: { id: string } }
  }
}>()

const settingsStore = useSettingsStore()
const layout = useLayoutStore()
const widgetStore = useWidgetStore()

// The chat-zone group suppresses its add-panel button — query the layout role,
// not the bare `'chat'` id.
const isChatGroup = computed(() => layout.isChatZoneGroup(props.params.group.id))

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
  return Object.values(PANEL_METADATA).filter(
    (meta) => !openIds.has(meta.id) && meta.id !== 'chat' && !meta.internal
  )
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
  Object.values(PANEL_METADATA).filter((m) => m.multiInstance && !m.internal)
)

// Panel-capable, enabled widgets not already docked. Seeded per widget (not from
// the generic PANEL_METADATA.widget kind) — see panel-widgets-api-design Q2.
const availablePanelWidgets = computed(() => {
  const api = props.params?.containerApi
  const openIds = api ? new Set(api.panels.map((p) => p.id)) : new Set<string>()
  return widgetStore.activeWidgets
    .filter((w) => widgetHasPanelSurface(w.manifest))
    .filter((w) => !openIds.has(widgetPanelId(w.manifest.id)))
    .map((w) => ({
      id: w.manifest.id,
      title: w.manifest.panel?.title ?? w.manifest.name,
      icon: w.manifest.icon
    }))
})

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
  if (availablePanelWidgets.value.length > 0) {
    groups.push(
      availablePanelWidgets.value.map((w) => ({
        label: w.title,
        icon: w.icon,
        onSelect: () => addWidgetPanelHere(w.id, w.title)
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
  if (baseId === 'terminal') {
    layout.addTerminalGroupPanel({ referenceId: props.params.activePanel?.id })
  } else if (baseId === 'chat') {
    void useChatStore()
      .createConversation()
      .then((id) => layout.openConversationPanel(id))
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

function addWidgetPanelHere(widgetId: string, title: string): void {
  const api = props.params?.containerApi
  if (!api) return
  const panelId = widgetPanelId(widgetId)
  const existing = api.panels.find((p) => p.id === panelId)
  if (existing) {
    existing.focus?.()
    return
  }
  const activePanel = props.params.activePanel
  api.addPanel({
    id: panelId,
    component: 'widgetPanel',
    title,
    tabComponent: 'panelTab',
    params: { widgetId },
    ...(activePanel && {
      position: { referencePanel: activePanel.id, direction: 'within' }
    })
  })
}
</script>
