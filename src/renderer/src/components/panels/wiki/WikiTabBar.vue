<template>
  <div
    class="flex items-stretch gap-0.5 px-1 pt-1 border-b border-default shrink-0 overflow-x-auto"
  >
    <div
      v-for="tab in tabs"
      :key="tab.id"
      class="group flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-t-md cursor-pointer max-w-48 select-none"
      :class="
        tab.id === activeTabId
          ? 'bg-default text-highlighted border border-b-0 border-default'
          : 'text-muted hover:text-highlighted border border-transparent'
      "
      role="tab"
      :aria-selected="tab.id === activeTabId"
      @click="emit('select', tab.id)"
      @mousedown.middle.prevent="emit('close', tab.id)"
    >
      <UIcon
        name="i-lucide-book-open-text"
        class="size-3 shrink-0 opacity-70"
      />
      <span class="truncate type-supporting">{{ tab.title || 'Untitled' }}</span>
      <!-- Dirty dot, or a close button on hover -->
      <span class="size-4 shrink-0 flex items-center justify-center">
        <span
          v-if="tab.isDirty"
          class="size-1.5 rounded-full bg-current opacity-80 group-hover:hidden"
          aria-label="Unsaved changes"
        />
        <UButton
          icon="i-lucide-x"
          size="2xs"
          variant="ghost"
          color="neutral"
          :class="
            tab.isDirty ? 'hidden group-hover:inline-flex' : 'opacity-0 group-hover:opacity-100'
          "
          aria-label="Close tab"
          @click.stop="emit('close', tab.id)"
        />
      </span>
    </div>

    <!-- New doc -->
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
  </div>
</template>

<script setup lang="ts">
import type { WikiTab } from '@renderer/types/wiki'

defineProps<{
  tabs: WikiTab[]
  activeTabId: string | null
}>()

const emit = defineEmits<{
  select: [id: string]
  close: [id: string]
  'new-doc': []
}>()
</script>
