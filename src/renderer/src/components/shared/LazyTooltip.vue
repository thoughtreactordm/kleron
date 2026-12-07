<template>
  <UTooltip
    v-if="active"
    disable-hoverable-content
    :ui="tooltipUi"
    v-bind="restAttrs"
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
// Tooltip popups default to non-hoverable `pointer-events-none` so an open hint
// never blocks clicks or drags on neighboring cards/rows underneath it.
import { computed, useAttrs } from 'vue'
import type { TooltipProps } from '@nuxt/ui'

defineOptions({ inheritAttrs: false })
defineProps<{ active: boolean }>()

const attrs = useAttrs()

const tooltipUi = computed<TooltipProps['ui']>(() => {
  const callerUi = attrs.ui as TooltipProps['ui']
  const content = callerUi?.content
  return {
    ...callerUi,
    content:
      typeof content === 'string'
        ? `pointer-events-none ${content}`
        : (content ?? 'pointer-events-none')
  }
})

const restAttrs = computed(() => {
  const rest = { ...attrs }
  delete rest.ui
  return rest
})
</script>
