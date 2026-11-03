<template>
  <section class="space-y-1.5">
    <p class="type-section-label text-muted">{{ label }}</p>
    <slot />
  </section>
</template>

<script setup lang="ts">
/** One labelled part of a Details panel, in FamiliarFacts' label style. */
defineProps<{ label: string }>()
</script>
