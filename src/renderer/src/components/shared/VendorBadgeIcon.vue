<template>
  <!-- The maker's glyph at full size (Anthropic for Claude), with the brand that
       serves it (Google, for Antigravity) as a small badge in the bottom-right
       corner. The chip's ring in the background colour cuts the badge out of
       the main glyph. The default slot replaces the main glyph (a Familiar's
       avatar, with its model as the badge). -->
  <UChip
    position="bottom-right"
    inset
    :ui="{
      root: 'shrink-0 align-middle',
      base: ['size-[55%] p-px bg-default text-highlighted', badgeClass]
    }"
    aria-hidden="true"
  >
    <slot>
      <UIcon
        :name="icon ?? ''"
        class="size-full"
      />
    </slot>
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
  /** Iconify name of the model's maker, drawn at full size, when the slot is empty. */
  icon?: string
  /** Iconify name of the brand that serves it, drawn as the corner badge. */
  badge: string
  /** Extra classes on the badge, e.g. to nudge it further out of the corner. */
  badgeClass?: string
}>()
</script>
