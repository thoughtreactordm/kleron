<template>
  <span class="inline-flex items-center gap-1.5">
    <template
      v-for="(column, i) in columns"
      :key="i"
    >
      <UIcon
        v-if="i > 0"
        name="i-tabler-arrow-right"
        class="size-3.5 shrink-0 text-dimmed"
        :class="{ '@max-md:hidden': compact }"
      />
      <!-- A narrow row keeps the title readable by showing only where the card ended up. -->
      <span
        class="inline-flex shrink-0 items-center gap-1"
        :class="{ '@max-md:hidden': compact && i < columns.length - 1 }"
      >
        <UIcon
          :name="column.icon"
          class="size-3.5 shrink-0"
          :class="column.color"
        />
        {{ column.title }}
      </span>
    </template>
  </span>
</template>

<script setup lang="ts">
import type { KleronCardColumn } from '@renderer/composables/useKleronCard'

defineProps<{
  columns: KleronCardColumn[]
  compact?: boolean
}>()
</script>
