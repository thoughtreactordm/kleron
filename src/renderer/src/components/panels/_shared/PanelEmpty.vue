<template>
  <div class="flex-1 flex flex-col items-center justify-center gap-3 text-center px-6 py-8">
    <UIcon
      :name="icon"
      class="size-10 text-dimmed"
    />
    <div>
      <p class="type-item-title text-muted">{{ title }}</p>
      <p
        v-if="description"
        class="type-supporting text-dimmed mt-1"
      >
        {{ description }}
      </p>
    </div>
    <div v-if="$slots.action">
      <slot name="action" />
    </div>
  </div>
</template>

<script setup lang="ts">
defineProps<{
  /** Icon name shown above the message (e.g. `i-lucide-inbox`). */
  icon: string
  /** Primary empty-state message. */
  title: string
  /** Optional secondary line explaining the empty state. */
  description?: string
}>()
</script>
