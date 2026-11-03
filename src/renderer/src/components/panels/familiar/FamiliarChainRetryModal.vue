<template>
  <UModal :title="discard ? `Discard changes and retry ${card}?` : `Retry ${card}?`">
    <template #body>
      <div class="space-y-3">
        <p
          v-if="discard"
          class="text-sm text-default"
        >
          The uncommitted changes in the Familiar worktree are reset first. The commits on the
          card's branch stay. Then a fresh session works the card again.
        </p>
        <p
          v-else
          class="text-sm text-default"
        >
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
          :label="discard ? 'Discard and retry' : 'Retry'"
          :icon="discard ? 'i-lucide-eraser' : 'i-lucide-rotate-ccw'"
          :color="discard ? 'error' : 'primary'"
          @click="emit('close', note.trim())"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Retry for the card a parked chain stopped on, opened through `useOverlay`;
 * closes with the note. `discard` words it as Discard changes and retry (D20).
 */
import { ref } from 'vue'

defineProps<{
  card: string
  discard?: boolean
}>()

const emit = defineEmits<{
  close: [note: string | null]
}>()

const note = ref('')
</script>
