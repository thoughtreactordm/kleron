<template>
  <DockviewProviders>
    <div class="flex items-center justify-between select-none group/tab">
      <UIcon
        v-if="icon"
        :name="icon"
        class="panel-tab-icon size-3.5 shrink-0 mr-2 transition-colors duration-120"
      />
      <span class="truncate text-inherit">{{ title }}</span>
      <UButton
        v-if="closeable"
        icon="i-lucide-x"
        size="xs"
        variant="ghost"
        color="neutral"
        :ui="{
          base: 'opacity-40 hover:opacity-100 hover:bg-transparent active:bg-transparent focus-visible:bg-transparent transition-opacity',
          icon: 'size-3'
        }"
        @click.stop="close"
        @mousedown.stop
      />
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { PANEL_METADATA } from '@shared/panels'
import DockviewProviders from '../panels/DockviewProviders.vue'

const props = defineProps<{
  params: {
    api: { id: string; title: string; close: () => void }
    params: Record<string, unknown>
    containerApi: unknown
  }
}>()

const panelId = computed(() => props.params?.api?.id ?? '')
const meta = computed(() => PANEL_METADATA[panelId.value])
const icon = computed(() => meta.value?.icon)
const title = computed(() => props.params?.api?.title ?? meta.value?.title ?? 'Panel')
const closeable = computed(() => meta.value?.closeable !== false)

function close(): void {
  props.params.api.close()
}
</script>
