<template>
  <!--
    `activation-mode="manual"`: Reka activates a tab on focus by default, so a
    stray focus on the strip would switch the open doc. Click and enter/space
    select regardless of the mode. Content is rendered by the owning panel, so
    this is a strip-only UTabs (`:content="false"`).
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
          :name="tabOf(item.value)?.icon ?? defaultIcon"
          class="size-3.5 shrink-0 opacity-70"
        />
        <span
          class="truncate"
          :class="{ italic: tabOf(item.value)?.loose }"
          >{{ titleOf(item.value) }}</span
        >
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

    <template
      v-if="$slots.leading"
      #list-leading
    >
      <slot name="leading" />
    </template>

    <template
      v-if="newLabel || $slots.trailing"
      #list-trailing
    >
      <UTooltip
        v-if="newLabel"
        :text="newLabel"
      >
        <UButton
          icon="i-lucide-file-plus"
          size="xs"
          color="neutral"
          variant="ghost"
          class="self-center ml-0.5"
          :aria-label="newLabel"
          @click="emit('new')"
        />
      </UTooltip>
      <!-- Pinned to the strip's right edge, after the tabs and the new button -->
      <div
        v-if="$slots.trailing"
        class="ms-auto flex items-center self-center"
      >
        <slot name="trailing" />
      </div>
    </template>
  </UTabs>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { computed } from 'vue'
import { PANEL_TABS_UI } from './panelTabs'

export interface DocTab {
  id: string
  title: string
  dirty?: boolean
  icon?: string
  /** A transient tab not tied to a pinned location — rendered in italics. */
  loose?: boolean
}

const props = withDefaults(
  defineProps<{
    tabs: DocTab[]
    activeTabId: string | null
    /** Icon for tabs that don't carry their own. */
    defaultIcon?: string
    /** Tooltip for the trailing "new" button; the button is hidden when unset. */
    newLabel?: string
  }>(),
  { defaultIcon: 'i-lucide-file-text', newLabel: undefined }
)

const emit = defineEmits<{
  select: [id: string]
  close: [id: string]
  new: []
}>()

// Labels are rendered in the `#leading` slot (alongside the icon, under one
// middle-click handler), so each item carries an empty `label`.
const tabItems = computed<TabsItem[]>(() => props.tabs.map((tab) => ({ value: tab.id, label: '' })))

function tabOf(id: string | number | undefined): DocTab | undefined {
  return props.tabs.find((t) => t.id === String(id))
}

function titleOf(id: string | number | undefined): string {
  const tab = tabOf(id)
  return (tab?.title || 'Untitled') + (tab?.dirty ? ' ●' : '')
}
</script>
