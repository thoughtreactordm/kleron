<template>
  <DockviewProviders>
    <div
      v-if="!isChatGroup"
      class="flex items-center h-full gap-0.5 px-1"
    >
      <PanelTabsOverflow
        :container-api="params.containerApi"
        :group="params.group"
        :active-panel="params.activePanel"
      />
      <template v-if="!isEdgeGroup">
        <IconButton
          :label="isSizeLocked ? 'Unlock panel size' : 'Lock panel size'"
          :icon="isSizeLocked ? 'i-tabler-lock' : 'i-tabler-lock-open'"
          size="xs"
          variant="ghost"
          :color="isSizeLocked ? 'primary' : 'secondary'"
          square
          @click="toggleSizeLock"
        />
        <IconButton
          :label="isMaximized ? 'Restore panel size' : 'Maximize panel'"
          :icon="isMaximized ? 'i-tabler-arrows-minimize' : 'i-tabler-arrows-maximize'"
          size="xs"
          variant="ghost"
          color="secondary"
          square
          @click="toggleMaximize"
        />
      </template>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, ref, onMounted, onBeforeUnmount } from 'vue'
import { useLayoutStore } from '@renderer/stores/layout'
import DockviewProviders from '../panels/DockviewProviders.vue'
import PanelTabsOverflow, {
  type OverflowContainerApiLike,
  type OverflowGroupLike,
  type OverflowPanelLike
} from './PanelTabsOverflow.vue'

// Minimal structural view of the Dockview container API surface this
// component touches. Dockview types it loosely through the action-component
// params, so we narrow to just the members used here.
interface ContainerGroupApi {
  location?: { type: string }
  setConstraints?: (constraints: Record<string, number>) => void
  width: number
  height: number
}
interface ContainerApi extends OverflowContainerApiLike {
  groups?: Array<OverflowGroupLike & { api: ContainerGroupApi }>
  getPanel?: (id: string) => { id: string; group?: { id: string } } | undefined
  hasMaximizedGroup?: () => boolean
  onDidMaximizedGroupChange?: (cb: () => void) => { dispose(): void }
  maximizeGroup?: (panel: unknown) => void
  exitMaximizedGroup?: () => void
}

const props = defineProps<{
  params: {
    containerApi: ContainerApi
    group: OverflowGroupLike
    activePanel?: OverflowPanelLike & { group: { id: string } }
  }
}>()

const layout = useLayoutStore()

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

// The chat-zone group hides its own header chrome — query the layout role, not
// the bare `'chat'` id.
const isChatGroup = computed(() => layout.isChatZoneGroup(props.params.group.id))

const isEdgeGroup = computed(() => {
  const api = props.params?.containerApi
  if (!api?.groups) return false
  const group = api.groups.find((g) => g.id === props.params.group.id)
  return group?.api?.location?.type === 'edge'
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
</script>
