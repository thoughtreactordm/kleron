<template>
  <DockviewProviders>
    <div class="panel-body">
      <TerminalPaneGroup :group-id="groupId" />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import DockviewProviders from './DockviewProviders.vue'
import TerminalPaneGroup from '../TerminalPaneGroup.vue'
import { useTerminalStore, PRIMARY_TERMINAL_GROUP_ID } from '@renderer/stores/terminal'
import { useLayoutStore } from '@renderer/stores/layout'

// Dockview passes panel context as `params` ({ api, params, containerApi }),
// mirroring DynamicTimerPanel. The group id is read from explicit params first,
// falling back to the Dockview panel id so the preset-built `terminal` panel
// (added without params) resolves to the primary group.
const props = defineProps<{
  params?: {
    api?: { id: string; title: string; close?: () => void }
    params?: { instanceId?: string; groupId?: string }
    containerApi?: unknown
  }
}>()

const terminalStore = useTerminalStore()
const layoutStore = useLayoutStore()

const groupId = computed(
  () =>
    props.params?.params?.instanceId ??
    props.params?.params?.groupId ??
    props.params?.api?.id ??
    PRIMARY_TERMINAL_GROUP_ID
)

onMounted(() => {
  terminalStore.ensureGroup(groupId.value)
  terminalStore.setActiveGroup(groupId.value)
})

// Auto-close a duplicated (non-primary) terminal panel once its last pane is
// gone. Guarded on prev > 0 so a freshly-created, not-yet-populated group isn't
// closed before its first tab lands. The primary `terminal` panel is exempt —
// it keeps its empty-state placeholder.
watch(
  () => terminalStore.getGroup(groupId.value)?.panes.length ?? 0,
  (count, prev) => {
    if (count === 0 && prev > 0 && groupId.value !== PRIMARY_TERMINAL_GROUP_ID) {
      layoutStore.closeInstancePanel(groupId.value)
    }
  }
)
</script>

<style scoped>
.panel-body {
  width: 100%;
  height: 100%;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
</style>
