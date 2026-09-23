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
import { useLayoutStore } from '@renderer/stores/layout'
import {
  usePanelCatalog,
  type CatalogContainerApi,
  type PanelCatalogKind
} from '@renderer/composables/usePanelCatalog'
import DockviewProviders from '../panels/DockviewProviders.vue'

interface ContainerApi extends CatalogContainerApi {
  groups?: Array<{ id: string; api: { location?: { type: string } } }>
}

const props = defineProps<{
  params: {
    containerApi: ContainerApi
    group: { id: string }
    activePanel?: { id: string; group: { id: string } }
  }
}>()

const layout = useLayoutStore()

// The chat-zone group suppresses its add-panel button — query the layout role,
// not the bare `'chat'` id.
const isChatGroup = computed(() => layout.isChatZoneGroup(props.params.group.id))

const isEdgeGroup = computed(() => {
  const api = props.params?.containerApi
  if (!api?.groups) return false
  const group = api.groups.find((g) => g.id === props.params.group.id)
  return group?.api?.location?.type === 'edge'
})

const catalog = usePanelCatalog(
  () => props.params?.containerApi,
  () => props.params.group.id,
  () => props.params.activePanel?.id
)

const KIND_ORDER: PanelCatalogKind[] = ['editor', 'panel', 'widget']

const menuItems = computed<DropdownMenuItem[][]>(() =>
  KIND_ORDER.map((kind) =>
    catalog.value
      .filter((entry) => entry.kind === kind)
      .map((entry) => ({ label: entry.label, icon: entry.icon, onSelect: entry.spawn }))
  ).filter((group) => group.length > 0)
)
</script>
