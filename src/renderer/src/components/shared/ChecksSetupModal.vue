<template>
  <UModal
    v-model:open="open"
    title="Set up checks"
    description="Kleron writes this file to .kleron/checks.json. It is tracked, so commit it with the project."
  >
    <template #body>
      <pre
        class="type-supporting font-mono text-default bg-elevated rounded-md p-3 overflow-auto max-h-80"
        >{{ suggestion?.text }}</pre>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2 w-full">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="open = false"
        />
        <UButton
          label="Write checks.json"
          :loading="writing"
          @click="emit('accept')"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { ChecksSuggestion } from '@shared/checks'

const open = defineModel<boolean>('open', { default: false })

defineProps<{
  suggestion: ChecksSuggestion | null
  writing: boolean
}>()

const emit = defineEmits<{
  accept: []
}>()
</script>
