<template>
  <!--
    `activation-mode="manual"`: Reka activates a tab on focus by default, so a
    stray focus on the strip would switch the open doc. Click and enter/space
    select regardless of the mode. Content is rendered by WikiPanel, so this is a
    strip-only UTabs (`:content="false"`).
  -->
  <UTabs
    :items="tabItems"
    :model-value="activeTabId ?? undefined"
    :content="false"
    activation-mode="manual"
    color="neutral"
    variant="link"
    size="xs"
    class="shrink-0"
    :ui="PANEL_TABS_UI"
    @update:model-value="(v: string | number) => emit('select', String(v))"
  >
    <template #leading="{ item }">
      <span
        class="flex items-center gap-1.5 min-w-0"
        @mousedown.middle.prevent="emit('close', String(item.value))"
      >
        <UIcon
          name="i-lucide-book-open-text"
          class="size-3.5 shrink-0 opacity-70"
        />
        <span class="truncate">{{ titleOf(item.value) }}</span>
      </span>
    </template>

    <!-- Close button — always visible (fixes the old hide-on-unfocused flaw) -->
    <template #trailing="{ item }">
      <UButton
        icon="i-lucide-x"
        size="2xs"
        variant="ghost"
        color="neutral"
        aria-label="Close tab"
        @click.stop="emit('close', String(item.value))"
      />
    </template>

    <template #list-trailing>
      <UTooltip text="New wiki doc">
        <UButton
          icon="i-lucide-file-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          class="self-center ml-0.5"
          aria-label="New wiki doc"
          @click="emit('new-doc')"
        />
      </UTooltip>
    </template>
  </UTabs>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { computed } from 'vue'
import type { WikiTab } from '@renderer/types/wiki'
import { PANEL_TABS_UI } from '../_shared/panelTabs'

const props = defineProps<{
  tabs: WikiTab[]
  activeTabId: string | null
}>()

const emit = defineEmits<{
  select: [id: string]
  close: [id: string]
  'new-doc': []
}>()

// Labels are rendered in the `#leading` slot (alongside the icon, under one
// middle-click handler), so each item carries an empty `label`.
const tabItems = computed<TabsItem[]>(() => props.tabs.map((tab) => ({ value: tab.id, label: '' })))

function titleOf(id: string | number | undefined): string {
  const tab = props.tabs.find((t) => t.id === String(id))
  return (tab?.title || 'Untitled') + (tab?.isDirty ? ' ●' : '')
}
</script>
