<template>
  <!--
    The strip draws the shade and the line; the tablist inside holds tabs only.
    Extra controls (the rail toggle, "new", the trailing slot) sit beside it,
    not in it: a tablist may only own tabs.
  -->
  <div
    class="flex shrink-0 items-stretch border-b border-default bg-elevated dark:bg-neutral-950/40"
  >
    <div
      v-if="$slots.leading"
      class="flex items-center ps-1"
    >
      <slot name="leading" />
    </div>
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
      class="min-w-0"
      :ui="DOC_TABS_UI"
      @update:model-value="(v: string | number) => emit('select', String(v))"
      @keydown.delete="onDeleteKey"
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

      <!-- Close: always visible (fixes the old hide-on-unfocused flaw). It sits
           inside the tab's own button, where a second control is invalid and
           unreachable, so it is a mouse target only: Delete on a focused tab is
           the keyboard path. -->
      <template #trailing="{ item }">
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- Delete on the focused tab is the keyboard path -->
        <span
          class="inline-flex size-4 items-center justify-center rounded-sm text-muted hover:bg-accented hover:text-default"
          title="Close tab"
          @click.stop="emit('close', String(item.value))"
        >
          <UIcon
            name="i-lucide-x"
            class="size-3"
          />
        </span>
      </template>
    </UTabs>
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
      class="ms-auto flex items-center self-center pe-1"
    >
      <slot name="trailing" />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { TabsItem } from '@nuxt/ui'
import { computed } from 'vue'
import { PANEL_TABS_UI_UNSHADED } from './panelTabs'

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
// The strip around the tablist paints the shade and the bottom line, so the
// list itself draws neither (the active tab still covers the strip's line).
const DOC_TABS_UI = {
  ...PANEL_TABS_UI_UNSHADED,
  list: `${PANEL_TABS_UI_UNSHADED.list} border-b-0`
}

const tabItems = computed<TabsItem[]>(() => props.tabs.map((tab) => ({ value: tab.id, label: '' })))

function tabOf(id: string | number | undefined): DocTab | undefined {
  return props.tabs.find((t) => t.id === String(id))
}

/** Delete on a focused tab closes it (Reka ids each trigger `…-trigger-<value>`). */
function onDeleteKey(e: KeyboardEvent): void {
  const id = (e.target as HTMLElement | null)?.id ?? ''
  const tab = props.tabs.find((t) => id.endsWith(`-trigger-${t.id}`))
  if (!tab) return
  e.preventDefault()
  emit('close', tab.id)
}

function titleOf(id: string | number | undefined): string {
  const tab = tabOf(id)
  return (tab?.title || 'Untitled') + (tab?.dirty ? ' ●' : '')
}
</script>
