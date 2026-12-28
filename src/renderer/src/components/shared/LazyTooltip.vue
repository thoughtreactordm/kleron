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
// Renders a Nuxt UI `UTooltip` only once `active` is true; until then it renders just the trigger.
// Tooltips are costly to create, so this avoids paying for hundreds up front. Popups default to
// non-hoverable `pointer-events-none` so an open hint never blocks clicks or drags underneath.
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
