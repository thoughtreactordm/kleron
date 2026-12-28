<template>
  <UModal
    :title="count === 1 ? 'Run this job again?' : `Run ${count} jobs again?`"
    @update:open="(v) => !v && emit('close', false)"
  >
    <template #body>
      <p class="text-sm text-default">{{ warning }}</p>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close', false)"
        />
        <UButton
          color="primary"
          label="Run again"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/** Asks before a delegate that had started is run again: its first run may have changed files. */
import { computed } from 'vue'
import { runAgainWarning } from '@renderer/stores/backgroundTasks'

const props = defineProps<{
  count: number
  /** How many of them had started, or may have. */
  started: number
}>()

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()

const warning = computed(() => runAgainWarning(props.count, props.started))
</script>
