<template>
  <!-- Asks in place before delegates that had started run again: their first run may have changed
       files. -->
  <ConfirmInPlace
    aria-label="Confirm running again"
    :text="runAgainWarning(count, started)"
    :label="label"
    icon="i-tabler-refresh"
    @cancel="emit('cancel')"
    @confirm="emit('confirm')"
  />
</template>

<script setup lang="ts">
import { runAgainWarning } from '@renderer/stores/backgroundTasks'
import ConfirmInPlace from '@renderer/components/shared/ConfirmInPlace.vue'

defineProps<{
  count: number
  /** How many of them had started, or may have. */
  started: number
  label: string
}>()

const emit = defineEmits<{ cancel: []; confirm: [] }>()
</script>
