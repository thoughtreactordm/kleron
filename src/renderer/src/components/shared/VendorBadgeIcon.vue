<template>
  <!-- The maker's glyph at full size (Anthropic for Claude), with the brand that
       serves it (Google, for Antigravity) as a small badge in the bottom-right
       corner. The chip's ring in the background colour cuts the badge out of
       the main glyph. -->
  <UChip
    position="bottom-right"
    inset
    :ui="{
      root: 'shrink-0 align-middle',
      base: 'size-[55%] p-px bg-default text-highlighted'
    }"
    aria-hidden="true"
  >
    <UIcon
      :name="icon"
      class="size-full"
    />
    <template #content>
      <UIcon
        :name="badge"
        class="size-full"
      />
    </template>
  </UChip>
</template>

<script setup lang="ts">
defineProps<{
  /** Iconify name of the model's maker, drawn at full size. */
  icon: string
  /** Iconify name of the brand that serves it, drawn as the corner badge. */
  badge: string
}>()
</script>
