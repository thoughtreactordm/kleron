<template>
  <UTooltip
    v-if="active"
    v-bind="$attrs"
  >
    <slot />
  </UTooltip>
  <slot v-else />
</template>

<script setup lang="ts">
// Renders a Nuxt UI `UTooltip` only once `active` is true; until then it renders
// just its trigger content (the default slot) with no wrapper. Tooltips are
// floating-ui / teleport-backed and comparatively expensive to instantiate, so
// deferring them until the owning surface is actually hovered/focused avoids
// paying for hundreds of them up front — e.g. a kanban board or table with many
// cards, where the tooltip is never seen until the pointer is on the card.
//
// All attrs (`text`, `:delay-duration`, `:content`, …) forward to `UTooltip`
// when active. The visible trigger (icon/badge) renders identically either way,
// so arming is imperceptible apart from the hover hint appearing on first hover.
defineOptions({ inheritAttrs: false })
defineProps<{ active: boolean }>()
</script>
