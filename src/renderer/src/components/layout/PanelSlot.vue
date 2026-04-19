<template>
  <div
    class="panel-slot"
    :class="[`panel-slot--${slotId}`, { 'panel-slot--drag-over': isDragOver }]"
    @dragover.prevent="onDragOver"
    @dragleave.self="isDragOver = false"
    @drop.prevent="onDrop"
  >
    <!-- Tab strip -->
    <div class="panel-slot__tabs" role="tablist">
      <PanelTab
        v-for="panelId in panels"
        :key="panelId"
        :panel-id="panelId"
        :slot-id="slotId"
        :title="getMeta(panelId).title"
        :icon="getMeta(panelId).icon"
        :is-active="panelId === activePanel"
        :closeable="getMeta(panelId).closeable !== false && slotId !== 'center'"
        :draggable="slotId !== 'center'"
        @activate="layout.setActiveTab(slotId, panelId)"
        @close="layout.setPanelOpen(slotId, panelId, false)"
      />
      <div class="panel-slot__tabs-spacer" />
      <button
        v-if="slotId === 'bottom'"
        class="panel-slot__collapse-btn"
        :aria-label="isCollapsed ? 'Expand panel' : 'Collapse panel'"
        @click="layout.setSlotCollapsed(slotId, !isCollapsed)"
      >
        <UIcon :name="isCollapsed ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" class="panel-slot__collapse-icon" />
      </button>
    </div>

    <!-- Panel body -->
    <div v-if="!isCollapsed" class="panel-slot__body" role="tabpanel">
      <div class="panel-slot__placeholder">
        <UIcon :name="getMeta(activePanel ?? '').icon || 'i-lucide-layout-panel-left'" class="panel-slot__placeholder-icon" />
        <span>{{ getMeta(activePanel ?? '').title || 'Empty' }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useLayoutStore } from '@renderer/stores/layout'
import type { PanelSlot as PanelSlotId } from '@shared/panels'
import { PANEL_METADATA } from '@shared/panels'
import PanelTab from './PanelTab.vue'

const props = defineProps<{ slotId: PanelSlotId }>()

const layout = useLayoutStore()
const panels = computed(() => layout.slots[props.slotId].panels)
const activePanel = computed(() => layout.slots[props.slotId].activePanel)
const isCollapsed = computed(() => layout.slots[props.slotId].collapsed)

const isDragOver = ref(false)

function getMeta(panelId: string): { title: string; icon: string; closeable?: boolean } {
  return PANEL_METADATA[panelId] ?? { title: panelId, icon: 'i-lucide-layout-panel-left', closeable: true }
}

function onDragOver(e: DragEvent): void {
  if (props.slotId === 'center') return
  isDragOver.value = true
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
}

function onDrop(e: DragEvent): void {
  isDragOver.value = false
  if (props.slotId === 'center' || !e.dataTransfer) return
  const panelId = e.dataTransfer.getData('application/panel-id')
  const fromSlot = e.dataTransfer.getData('application/panel-slot') as PanelSlotId
  if (panelId && fromSlot) layout.movePanel(fromSlot, props.slotId, panelId)
}
</script>

<style scoped>
.panel-slot {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--ui-bg);
  transition: background 150ms ease-out;
}

.panel-slot--drag-over {
  background: color-mix(in oklab, var(--ui-text) 6%, var(--ui-bg));
}

/* Slot-specific borders to form panel dividers */
.panel-slot--left  { border-right: 1px solid var(--ui-border); }
.panel-slot--right { border-left: 1px solid var(--ui-border); }
.panel-slot--bottom { border-top: 1px solid var(--ui-border); }

/* Tab strip */
.panel-slot__tabs {
  display: flex;
  align-items: stretch;
  height: 2rem;
  background: var(--ui-bg);
  border-bottom: 1px solid var(--ui-border);
  overflow-x: auto;
  overflow-y: hidden;
  flex-shrink: 0;
  scrollbar-width: none;
}
.panel-slot__tabs::-webkit-scrollbar { display: none; }

.panel-slot__tabs-spacer {
  flex: 1;
}

.panel-slot__collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 0.5rem;
  background: transparent;
  border: none;
  border-left: 1px solid var(--ui-border);
  color: var(--ui-text-muted);
  cursor: pointer;
  flex-shrink: 0;
  transition: color 120ms ease-out, background 120ms ease-out;
}

.panel-slot__collapse-btn:hover {
  color: var(--ui-text-highlighted);
  background: var(--ui-bg-elevated);
}

.panel-slot__collapse-icon {
  width: 0.875rem;
  height: 0.875rem;
}

/* Panel body */
.panel-slot__body {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.panel-slot__placeholder {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  color: var(--ui-text-dimmed);
  font-size: 0.8125rem;
  font-style: italic;
  user-select: none;
}

.panel-slot__placeholder-icon {
  width: 1.5rem;
  height: 1.5rem;
  opacity: 0.4;
}
</style>
