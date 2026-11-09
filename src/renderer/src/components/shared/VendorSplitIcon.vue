<template>
  <!-- Two glyphs in one square, split along the diagonal: the top-left half is
       the brand that fronts the model (Google), the bottom-right half the vendor
       that serves it (Anthropic, OpenAI). No Nuxt UI primitive composes icons,
       so the clip is the one piece of hand-written styling here. -->
  <span
    class="relative inline-block shrink-0 align-middle"
    aria-hidden="true"
  >
    <UIcon
      :name="primary"
      class="absolute inset-0 size-full [clip-path:polygon(0_0,94%_0,0_94%)]"
    />
    <UIcon
      :name="secondary"
      class="absolute inset-0 size-full [clip-path:polygon(100%_6%,100%_100%,6%_100%)]"
    />
  </span>
</template>

<script setup lang="ts">
defineProps<{
  /** Iconify name drawn in the top-left half. */
  primary: string
  /** Iconify name drawn in the bottom-right half. */
  secondary: string
}>()
</script>
