<template>
  <UModal :title="`Retry ${card}?`">
    <template #body>
      <div class="space-y-3">
        <p class="text-sm text-default">
          A fresh session works the card again on its branch, told why the last attempt failed.
        </p>
        <UFormField
          label="Note for the attempt"
          description="Optional. It's added to the prompt, after the failure."
        >
          <UTextarea
            v-model="note"
            :rows="3"
            autoresize
            placeholder="The fixture moved to tests/fixtures; regenerate it there."
            class="w-full"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          label="Cancel"
          @click="emit('close', null)"
        />
        <UButton
          label="Retry"
          icon="i-lucide-rotate-ccw"
          @click="emit('close', note.trim())"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/** Retry for the card a parked chain stopped on, opened through `useOverlay`; closes with the note. */
import { ref } from 'vue'

defineProps<{
  card: string
}>()

const emit = defineEmits<{
  close: [note: string | null]
}>()

const note = ref('')
</script>
