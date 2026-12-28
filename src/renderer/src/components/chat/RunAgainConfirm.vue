<template>
  <!-- Asks in place before delegates that had started run again: their first run may have changed
       files. -->
  <div
    class="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1.5"
    role="group"
    aria-label="Confirm running again"
    @keydown.esc.stop="emit('cancel')"
  >
    <p class="flex min-w-0 flex-1 items-start gap-1.5 text-xs text-default">
      <UIcon
        name="i-tabler-alert-triangle"
        class="mt-0.5 size-3.5 shrink-0 text-warning"
      />
      <span>{{ runAgainWarning(count, started) }}</span>
    </p>
    <UButton
      ref="cancelButton"
      label="Cancel"
      size="xs"
      color="neutral"
      variant="ghost"
      @click="emit('cancel')"
    />
    <UButton
      :label="label"
      icon="i-tabler-refresh"
      size="xs"
      color="primary"
      @click="confirm"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'
import { runAgainWarning } from '@renderer/stores/backgroundTasks'

defineProps<{
  count: number
  /** How many of them had started, or may have. */
  started: number
  label: string
}>()

const emit = defineEmits<{ cancel: []; confirm: [] }>()

// The button that opened this is gone, and the keyboard focus with it.
const cancelButton = useTemplateRef<{ $el: HTMLElement }>('cancelButton')
onMounted(() => cancelButton.value?.$el.focus())

/** The second click of a double click lands here, where the first one opened this. */
function confirm(event: MouseEvent): void {
  if (event.detail > 1) return
  emit('confirm')
}
</script>
