<template>
  <div
    v-if="entry.items"
    class="flex flex-wrap gap-1"
  >
    <span
      v-for="(item, i) in entry.items"
      :key="i"
      class="type-supporting rounded bg-elevated px-1.5 py-0.5 text-muted"
    >
      {{ item }}
    </span>
  </div>
  <div
    v-else
    class="type-supporting text-muted break-words"
  >
    {{ entry.value || '—' }}
  </div>
</template>

<script setup lang="ts">
import type { FrontmatterEntry } from '@renderer/utils/frontmatter'

/** Read-only display of one frontmatter value: chips for a list, text otherwise. */
defineProps<{ entry: FrontmatterEntry }>()
</script>
