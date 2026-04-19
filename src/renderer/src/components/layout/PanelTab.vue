<template>
  <DockviewProviders>
    <div class="flex items-center gap-1.5 px-2 select-none group/tab">
      <UIcon v-if="icon" :name="icon" class="size-3.5 shrink-0 text-inherit opacity-70" />
      <span class="truncate text-inherit">{{ title }}</span>
      <UButton
        v-if="closeable"
        icon="i-lucide-x"
        size="xs"
        variant="ghost"
        color="neutral"
        class="opacity-0 group-hover/tab:opacity-100 !size-4 shrink-0"
        :ui="{ icon: 'size-3' }"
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
