<template>
  <!-- AgentSelector's popover body: provider rail + command palette, same ui overrides. -->
  <div class="flex min-h-0 flex-1 items-stretch">
    <div
      v-if="!searchTerm"
      class="w-[5.5rem] shrink-0 overflow-y-auto border-e border-default bg-elevated/40 p-1"
      @mousedown.prevent
    >
      <UNavigationMenu
        orientation="vertical"
        :items="railItems"
        variant="pill"
        :ui="{
          list: 'gap-0.5',
          link: 'flex-col items-center justify-center gap-1.5 px-1 py-2.5 text-[11px] leading-tight text-center',
          linkLeadingIcon: 'size-6',
          linkLabel: 'truncate w-full'
        }"
      />
    </div>
    <UCommandPalette
      v-model:search-term="searchTerm"
      :model-value="state.modelId"
      :groups="groups"
      :disabled="state.streaming"
      :placeholder="searchTerm ? 'Search models…' : 'Search all models…'"
      value-key="id"
      preserve-group-order
      class="min-w-0 flex-1"
      :fuse="{
        fuseOptions: { ignoreLocation: true, threshold: 0.2, keys: ['label', 'suffix'] },
        matchAllWhenSearchEmpty: true
      }"
      :ui="{
        root: 'min-h-0',
        input: '[&>input]:text-sm',
        content: 'flex-1 min-h-0',
        viewport: 'min-h-0',
        item: 'py-2',
        footer: 'shrink-0 px-2 py-1.5'
      }"
      @update:model-value="onSelect"
    >
      <template #item-leading="{ item }">
        <UIcon
          :name="brandOf(item.brand).icon"
          class="size-5 shrink-0"
        />
      </template>
      <template #item-trailing="{ item }">
        <AgentSelectorTrailing
          :meta="{
            badges: item.caps.map((c: keyof typeof CAP_BADGES) => CAP_BADGES[c]),
            metered: false,
            available: true
          }"
        />
      </template>
      <template
        v-if="$slots.footer"
        #footer
      >
        <slot name="footer" />
      </template>
    </UCommandPalette>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { NavigationMenuItem } from '@nuxt/ui'
import AgentSelectorTrailing from '@renderer/components/shared/AgentSelectorTrailing.vue'
import { BRANDS, CAP_BADGES, MODELS, brandOf, pickModel, state } from './fixtures'

const emit = defineEmits<{ picked: [] }>()
const searchTerm = ref('')
const activeBrand = ref(brandOf(MODELS.find((m) => m.id === state.modelId)!.brand).id)

const railItems = computed<NavigationMenuItem[]>(() =>
  BRANDS.map((b) => ({
    label: b.label,
    icon: b.icon,
    active: b.id === activeBrand.value,
    onSelect: () => (activeBrand.value = b.id)
  }))
)
const groups = computed(() =>
  BRANDS.filter((b) => searchTerm.value || b.id === activeBrand.value).map((b) => ({
    id: b.id,
    label: searchTerm.value ? b.label : undefined,
    items: MODELS.filter((m) => m.brand === b.id).map((m) => ({
      ...m,
      suffix: searchTerm.value ? b.label : m.raw,
      active: m.id === state.modelId,
      disabled: state.streaming
    }))
  }))
)
function onSelect(v: unknown): void {
  const id = typeof v === 'string' ? v : (v as { id?: string } | undefined)?.id
  if (!id) return
  pickModel(id)
  searchTerm.value = ''
  emit('picked')
}
</script>
