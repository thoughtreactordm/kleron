<template>
  <div class="flex items-center justify-between gap-2 border-b border-default px-4 py-2 shrink-0">
    <div class="flex items-center gap-2 min-w-0">
      <UIcon
        v-if="icon"
        :name="icon"
        class="size-4 text-dimmed shrink-0"
      />
      <div class="min-w-0">
        <p class="type-panel-title text-toned truncate">{{ title }}</p>
        <p
          v-if="subtitle"
          class="type-supporting text-muted truncate"
        >
          {{ subtitle }}
        </p>
      </div>
    </div>
    <div
      v-if="$slots.actions"
      class="flex items-center gap-1 shrink-0"
    >
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  /** Panel title shown in the header. */
  title: string
  /** Optional secondary line beneath the title. */
  subtitle?: string
  /** Optional leading icon name (e.g. `i-lucide-settings`). */
  icon?: string
}>()
</script>
