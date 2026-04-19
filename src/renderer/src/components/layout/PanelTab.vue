<template>
  <div
    role="tab"
    :aria-selected="isActive"
    class="panel-tab"
    :class="{ 'panel-tab--active': isActive }"
    :draggable="draggable"
    tabindex="0"
    @click="emit('activate')"
    @keydown.enter.prevent="emit('activate')"
    @keydown.space.prevent="emit('activate')"
    @dragstart="onDragStart"
  >
    <UIcon v-if="icon" :name="icon" class="panel-tab__icon" />
    <span class="panel-tab__title">{{ title }}</span>
    <button
      v-if="closeable"
      class="panel-tab__close"
      aria-label="Close panel"
      tabindex="-1"
      @click.stop="emit('close')"
    >
      <UIcon name="i-lucide-x" class="panel-tab__close-icon" />
    </button>
  </div>
</template>

<script setup lang="ts">
interface Props {
  panelId: string
  slotId: string
  title: string
  icon?: string
  isActive?: boolean
  closeable?: boolean
  draggable?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  isActive: false,
  closeable: true,
  draggable: true
})

const emit = defineEmits<{
  activate: []
  close: []
}>()

function onDragStart(e: DragEvent): void {
  if (!e.dataTransfer) return
  e.dataTransfer.setData('application/panel-id', props.panelId)
  e.dataTransfer.setData('application/panel-slot', props.slotId)
  e.dataTransfer.effectAllowed = 'move'
}
</script>

<style scoped>
.panel-tab {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0 0.625rem;
  height: 100%;
  min-width: 6rem;
  max-width: 12rem;
  cursor: pointer;
  user-select: none;
  color: var(--ui-text-muted);
  background: var(--ui-bg-elevated);
  border-right: 1px solid var(--ui-border);
  font-size: 0.8125rem;
  transition:
    background 120ms ease-out,
    color 120ms ease-out,
    box-shadow 120ms ease-out;
  outline: none;
  flex-shrink: 0;
}

.panel-tab:hover {
  background: var(--ui-bg-accented);
  color: var(--ui-text-highlighted);
}

.panel-tab:focus-visible {
  outline: 1px solid var(--ui-border-accented);
  outline-offset: -1px;
}

.panel-tab--active {
  background: var(--ui-bg-muted);
  color: var(--ui-text-highlighted);
  box-shadow: inset 0 -2px 0 0 var(--ui-text-highlighted);
}

.panel-tab__icon {
  width: 0.8125rem;
  height: 0.8125rem;
  flex-shrink: 0;
  opacity: 0.75;
}

.panel-tab--active .panel-tab__icon {
  opacity: 1;
}

.panel-tab__title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-tab__close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1rem;
  height: 1rem;
  border-radius: 3px;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  opacity: 0;
  padding: 0;
  flex-shrink: 0;
  transition:
    opacity 120ms ease-out,
    background 120ms ease-out;
}

.panel-tab:hover .panel-tab__close,
.panel-tab--active .panel-tab__close {
  opacity: 0.55;
}

.panel-tab__close:hover {
  background: color-mix(in oklab, var(--ui-text) 15%, transparent);
  opacity: 1 !important;
}

.panel-tab__close-icon {
  width: 0.75rem;
  height: 0.75rem;
}
</style>
