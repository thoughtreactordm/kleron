<template>
  <UModal
    v-model:open="openModel"
    :title="title"
    :description="description"
    :ui="{ content: 'sm:max-w-lg p-0 overflow-hidden' }"
  >
    <template #content>
      <UCommandPalette
        v-model:search-term="searchTerm"
        :groups="stableGroups"
        :loading="refreshing"
        :placeholder="placeholder"
        :close="true"
        :preserve-group-order="preserveGroupOrder"
        :fuse="fuse"
        :ui="{
          root: 'max-h-[min(28rem,75vh)]',
          input: '[&>input]:text-sm',
          viewport: `max-h-[min(21rem,55vh)] ${listClass}`,
          item: 'py-2',
          footer: 'px-2.5 py-1.5'
        }"
        @update:open="openModel = $event"
        @update:model-value="onSelect"
      >
        <template
          v-if="$slots['item-leading']"
          #item-leading="slotProps"
        >
          <slot
            name="item-leading"
            v-bind="slotProps"
          />
        </template>

        <template
          v-if="$slots['item-trailing']"
          #item-trailing="slotProps"
        >
          <slot
            name="item-trailing"
            v-bind="slotProps"
          />
        </template>

        <template #empty>
          <div class="flex flex-col items-center justify-center py-8 gap-1 text-muted">
            <UIcon
              name="i-tabler-search-off"
              class="size-5"
            />
            <span class="text-sm">{{ emptyText }}</span>
          </div>
        </template>

        <template #footer>
          <div class="flex items-center justify-between gap-2 type-micro text-dimmed leading-none">
            <span class="truncate">{{ footerHint }}</span>
            <span class="hidden sm:flex items-center gap-1 shrink-0">
              <UKbd value="arrowup" />
              <UKbd value="arrowdown" />
              <span>navigate</span>
              <UKbd value="enter" />
              <span>select</span>
              <UKbd value="escape" />
              <span>close</span>
            </span>
          </div>
        </template>
      </UCommandPalette>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { paletteFuse, usePaletteGroups } from '@renderer/composables/usePaletteGroups'

const props = withDefaults(
  defineProps<{
    open: boolean
    title: string
    description?: string
    placeholder?: string
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    groups: CommandPaletteGroup<any>[]
    emptyText?: string
    footerHint?: string
    resultLimit?: number
    preserveGroupOrder?: boolean
  }>(),
  {
    description: undefined,
    placeholder: 'Search…',
    emptyText: 'No matching options',
    footerHint: 'Type to filter',
    resultLimit: 80,
    preserveGroupOrder: true
  }
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  select: [item: CommandPaletteItem]
}>()

const openModel = computed({
  get: () => props.open,
  set: (v: boolean) => emit('update:open', v)
})

const searchTerm = ref('')
const {
  groups: stableGroups,
  refreshing,
  listClass
} = usePaletteGroups({
  open: () => props.open,
  view: [() => searchTerm.value],
  build: () => props.groups
})
const fuse = computed(() =>
  paletteFuse(['label', 'description', 'suffix'], { resultLimit: props.resultLimit })
)

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) searchTerm.value = ''
  }
)

function onSelect(item: unknown): void {
  if (!item || typeof item !== 'object') return
  const entry = item as CommandPaletteItem
  // Let UCommandPalette drill into nested children instead of closing.
  if (entry.children && entry.children.length > 0) return
  emit('select', entry)
  openModel.value = false
}
</script>
