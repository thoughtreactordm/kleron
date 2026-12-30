<template>
  <div
    class="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1.5"
    role="group"
    @keydown.esc.stop="emit('cancel')"
  >
    <p class="flex min-w-0 flex-1 items-start gap-1.5 text-xs text-default">
      <UIcon
        name="i-tabler-alert-triangle"
        class="mt-0.5 size-3.5 shrink-0 text-warning"
      />
      <span>{{ text }}</span>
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
      :icon="icon"
      size="xs"
      color="primary"
      @click="confirm"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, useTemplateRef } from 'vue'

defineProps<{ text: string; label: string; icon: string }>()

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
