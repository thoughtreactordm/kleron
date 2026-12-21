<template>
  <aside
    class="wiki-frontmatter shrink-0 w-56 overflow-hidden border-r border-default"
    aria-label="Document properties"
  >
    <!-- Fixed-width inner so content never reflows while the rail animates -->
    <div class="w-56 h-full overflow-auto px-3 py-4">
      <p
        class="type-supporting text-dimmed uppercase tracking-wide mb-2 px-2 flex items-center gap-1.5"
      >
        <UIcon
          name="i-tabler-info-circle"
          class="size-3.5"
        />
        Properties
      </p>

      <dl
        v-if="entries.length > 0"
        class="flex flex-col gap-2.5"
      >
        <div
          v-for="entry in entries"
          :key="entry.key"
          class="flex flex-col gap-0.5 px-2"
        >
          <dt class="type-supporting text-dimmed truncate">{{ entry.key }}</dt>
          <dd><FrontmatterValue :entry="entry" /></dd>
        </div>
      </dl>

      <p
        v-else
        class="type-supporting text-dimmed px-2 italic"
      >
        No metadata
      </p>
    </div>
  </aside>
</template>

<script setup lang="ts">
import type { FrontmatterEntry } from '@renderer/utils/frontmatter'
import FrontmatterValue from '../_shared/FrontmatterValue.vue'

defineProps<{
  /** Parsed frontmatter rows for the current document. */
  entries: FrontmatterEntry[]
}>()
</script>
