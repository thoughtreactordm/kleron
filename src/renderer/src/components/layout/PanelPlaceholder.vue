<template>
  <DockviewProviders>
    <div class="panel-placeholder">
      <UIcon
        :name="meta.icon"
        class="panel-placeholder__icon"
      />
      <span class="panel-placeholder__title">{{ meta.title }}</span>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { PANEL_METADATA } from '@shared/panels'
import DockviewProviders from '../panels/DockviewProviders.vue'

const props = defineProps<{
  params: {
    api: { id: string; title: string }
    params: Record<string, unknown>
    containerApi: unknown
  }
}>()

const meta = computed(() => {
  const id = props.params?.api?.id ?? ''
  return (
    PANEL_METADATA[id] ?? {
      title: props.params?.api?.title ?? 'Panel',
      icon: 'i-lucide-layout-panel-left'
    }
  )
})
</script>

<style scoped>
.panel-placeholder {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  color: var(--ui-text-dimmed);
  font-size: var(--text-xs);
  font-style: italic;
  user-select: none;
  background: var(--ui-bg);
}

.panel-placeholder__icon {
  width: 1.5rem;
  height: 1.5rem;
  opacity: 0.4;
}

.panel-placeholder__title {
  font-weight: 500;
}
</style>
