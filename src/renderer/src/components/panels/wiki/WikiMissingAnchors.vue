<template>
  <!-- Anchors cards cite that the doc no longer has (K32), so a renamed
       heading or deleted decision row never drops its cards silently. -->
  <section
    class="flex shrink-0 flex-wrap items-center gap-2 border-t border-default px-6 py-3"
    aria-label="Missing anchors"
  >
    <UIcon
      name="i-lucide-unlink"
      class="size-4 text-error"
    />
    <h2 class="type-supporting font-medium text-muted">Missing anchors</h2>
    <WikiSectionChip
      v-for="group in groups"
      :key="group.label"
      :group="group"
      show-anchor
      missing
    />
  </section>
</template>

<script setup lang="ts">
import type { SpecChipGroup } from '@renderer/composables/useSpecChips'
import WikiSectionChip from './WikiSectionChip.vue'

defineProps<{ groups: SpecChipGroup[] }>()
</script>
