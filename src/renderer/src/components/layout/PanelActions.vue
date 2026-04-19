<template>
  <DockviewProviders>
    <div v-if="!isChatGroup" class="flex items-center pr-1">
      <UDropdownMenu
        v-if="closedPanels.length > 0"
        :items="menuItems"
        size="sm"
        :modal="false"
        :content="{ align: 'end' }"
        :ui="{ content: 'min-w-36' }"
      >
        <button
          class="flex items-center justify-center size-6 rounded hover:bg-[var(--dv-icon-hover-background-color)] text-[var(--dv-activegroup-hiddenpanel-tab-color)] hover:text-[var(--dv-activegroup-visiblepanel-tab-color)] transition-colors"
          title="Add panel"
        >
          <UIcon name="i-lucide-plus" class="size-3.5" />
        </button>
      </UDropdownMenu>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { DropdownMenuItem } from '@nuxt/ui'
import { PANEL_METADATA } from '@shared/panels'
import DockviewProviders from '../panels/DockviewProviders.vue'

const props = defineProps<{
  params: {
    containerApi: { panels: Array<{ id: string }>; addPanel: Function }
    group: { id: string }
    activePanel?: { id: string; group: { id: string } }
  }
}>()

const isChatGroup = computed(() => {
  const api = props.params?.containerApi
  if (!api) return false
  const chatPanel = (api as any).getPanel?.('chat')
  return chatPanel && chatPanel.group?.id === props.params.group.id
})

const closedPanels = computed(() => {
  const api = props.params?.containerApi
  if (!api) return []
  const openIds = new Set(api.panels.map((p) => p.id))
  return Object.values(PANEL_METADATA).filter((meta) => !openIds.has(meta.id) && meta.id !== 'chat')
})

const menuItems = computed<DropdownMenuItem[][]>(() => [
  closedPanels.value.map((meta) => ({
    label: meta.title,
    icon: meta.icon,
    onSelect: () => addPanelSplit(meta.id)
  }))
])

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
</script>
