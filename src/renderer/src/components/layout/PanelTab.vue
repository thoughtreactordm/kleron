<template>
  <div class="flex items-center gap-1.5 px-2 select-none">
    <UIcon v-if="icon" :name="icon" class="size-3.5 shrink-0 text-inherit opacity-70" />
    <span class="truncate text-inherit">{{ title }}</span>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { PANEL_METADATA } from '@shared/panels'

const props = defineProps<{
  params: {
    api: { id: string; title: string }
    params: Record<string, unknown>
    containerApi: unknown
  }
}>()

const panelId = computed(() => props.params?.api?.id ?? '')
const meta = computed(() => PANEL_METADATA[panelId.value])
const icon = computed(() => meta.value?.icon)
const title = computed(() => props.params?.api?.title ?? meta.value?.title ?? 'Panel')
</script>
