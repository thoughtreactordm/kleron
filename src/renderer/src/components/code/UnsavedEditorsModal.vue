<template>
  <UModal
    :open="unsavedGate.open"
    title="Unsaved changes"
    :description="description"
    :dismissible="!unsavedGate.busy"
    :close="!unsavedGate.busy"
    @update:open="(open) => !open && answerUnsavedGate('cancel')"
  >
    <template #body>
      <ul class="flex max-h-48 flex-col gap-1 overflow-y-auto text-sm">
        <li
          v-for="file in unsavedGate.files"
          :key="file"
          class="truncate font-mono text-xs"
        >
          {{ file }}
        </li>
      </ul>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-between gap-2">
        <UButton
          label="Discard"
          color="error"
          variant="ghost"
          icon="i-lucide-trash-2"
          :disabled="unsavedGate.busy"
          @click="answerUnsavedGate('discard')"
        />
        <div class="flex gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="outline"
            :disabled="unsavedGate.busy"
            @click="answerUnsavedGate('cancel')"
          />
          <UButton
            label="Save all"
            icon="i-lucide-save"
            :loading="unsavedGate.busy"
            @click="answerUnsavedGate('save')"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { answerUnsavedGate, unsavedGate } from '@renderer/composables/useUnsavedEditorsGate'

const description = computed(() => {
  const n = unsavedGate.files.length
  return `${n === 1 ? 'This file has' : `${n} files have`} unsaved edits. Save them before closing?`
})
</script>
