<template>
  <!-- One status vocabulary for every inventory: colour + shape, with the word in a tooltip. -->
  <UTooltip :text="text">
    <span
      class="inline-block size-2.5 rounded-full shrink-0"
      :class="STATUS_DOT_CLASS[status]"
      :aria-label="text"
      role="img"
    />
  </UTooltip>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  STATUS_DOT_CLASS,
  STATUS_DOT_LABEL,
  type StatusDotState
} from '@renderer/composables/statusDot'

const props = defineProps<{
  status: StatusDotState
  /** Overrides the default word, e.g. "Loaded in VRAM" instead of "Running". */
  label?: string
}>()

const text = computed(() => props.label ?? STATUS_DOT_LABEL[props.status])
</script>
