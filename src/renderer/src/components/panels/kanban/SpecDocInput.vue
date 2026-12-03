<template>
  <UInputMenu
    :model-value="(wikiIndex.ready.value && modelValue) || undefined"
    :items="items"
    value-key="value"
    :filter-fields="['label', 'value']"
    :clear="!!modelValue"
    :size="size"
    icon="i-lucide-book-open"
    :placeholder="placeholder"
    open-on-click
    class="w-full"
    @update:model-value="(v) => emit('update:modelValue', typeof v === 'string' ? v : '')"
  >
    <template #empty> No wiki docs match. </template>
  </UInputMenu>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useWikiIndex } from '@renderer/composables/useWikiIndex'

/**
 * A wiki doc picker (spec-spec-to-ship K5): searches the vault's docs by title
 * and name, and models the doc name. An empty string means none.
 */
withDefaults(
  defineProps<{
    modelValue?: string
    placeholder?: string
    size?: 'xs' | 'sm' | 'md'
  }>(),
  { modelValue: '', placeholder: 'Search wiki docs…', size: 'md' }
)

const emit = defineEmits<{ 'update:modelValue': [name: string] }>()

const wikiIndex = useWikiIndex()

const items = computed(() =>
  wikiIndex.entries.value
    .filter((e) => e.kind === 'wiki')
    .map((e) => ({
      label: e.title || e.name,
      value: e.name,
      description: e.title && e.title !== e.name ? e.name : undefined
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
)
</script>
