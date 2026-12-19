<template>
  <div
    class="shrink-0 flex flex-wrap items-center gap-1.5 px-2 py-1 border-b border-default bg-elevated dark:bg-neutral-950/40"
    data-testid="browser-annotate-bar"
  >
    <div
      class="flex items-center gap-0.5"
      role="group"
      aria-label="Annotate mode"
    >
      <UButton
        label="DOM Pins"
        icon="i-lucide-crosshair"
        size="xs"
        :variant="mode === 'dom' ? 'solid' : 'ghost'"
        :color="mode === 'dom' ? 'primary' : 'neutral'"
        :aria-pressed="mode === 'dom'"
        :disabled="disabled"
        data-testid="annotate-mode-dom"
        @click="emit('update:mode', 'dom')"
      />
      <UButton
        label="Highlight Text"
        icon="i-lucide-highlighter"
        size="xs"
        :variant="mode === 'text' ? 'solid' : 'ghost'"
        :color="mode === 'text' ? 'warning' : 'neutral'"
        :aria-pressed="mode === 'text'"
        :disabled="disabled"
        data-testid="annotate-mode-text"
        @click="emit('update:mode', 'text')"
      />
    </div>

    <div class="flex items-center gap-1.5 border-l border-default pl-1.5 min-w-0">
      <template v-if="mode === 'dom' && targetItemIndex !== null">
        <UBadge
          :label="`Adding to Pin #${targetItemIndex}`"
          size="xs"
          color="primary"
          variant="subtle"
          class="shrink-0 tabular-nums"
          data-testid="annotate-target-badge"
        />
        <UButton
          label="New pin"
          size="xs"
          variant="ghost"
          color="neutral"
          class="shrink-0"
          data-testid="annotate-new-pin-btn"
          @click="emit('clear-target')"
        />
      </template>
      <span
        v-else-if="mode === 'dom'"
        class="type-micro text-muted truncate"
      >
        Click page elements to drop numbered pins
      </span>
      <template v-else-if="mode === 'text'">
        <span class="type-micro text-muted truncate"> Highlight text on the page to annotate </span>
        <UButton
          label="Pin selection"
          icon="i-lucide-quote"
          size="xs"
          variant="soft"
          color="warning"
          class="shrink-0"
          :disabled="disabled"
          data-testid="annotate-capture-text-btn"
          @click="emit('capture-text')"
        />
      </template>
    </div>

    <div class="ml-auto flex items-center gap-1 shrink-0">
      <UButton
        label="Done"
        size="xs"
        variant="outline"
        color="neutral"
        data-testid="annotate-done-btn"
        @click="emit('done')"
      >
        <template #trailing>
          <UKbd
            value="Esc"
            size="sm"
          />
        </template>
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { BrowserAnnotateMode } from '@shared/preview/annotations'

withDefaults(
  defineProps<{
    mode: BrowserAnnotateMode
    targetItemIndex: number | null
    disabled?: boolean
  }>(),
  {
    disabled: false
  }
)

const emit = defineEmits<{
  'update:mode': [mode: BrowserAnnotateMode]
  'clear-target': []
  'capture-text': []
  done: []
}>()
</script>
