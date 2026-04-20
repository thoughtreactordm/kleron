<template>
  <DockviewProviders>
    <div
      v-if="!isChatGroup"
      class="flex items-center h-full gap-0.5 px-1"
    >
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
        v-if="closedPanels.length > 0"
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
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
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

const isMaximized = ref(false)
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
