<template>
  <UModal title="Delete card?">
    <template #body>
      <p
        v-if="archive"
        class="text-sm text-default"
      >
        Delete <strong>{{ title }}</strong
        >? The card file moves to <code>.kleron/board/.arch/</code>, so you can restore it from
        there.
      </p>
      <p
        v-else
        class="text-sm text-default"
      >
        Permanently delete <strong>{{ title }}</strong
        >? This cannot be undone.
      </p>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          label="Cancel"
          @click="emit('close', false)"
        />
        <UButton
          color="error"
          label="Delete"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Single-card delete confirm. Opened through `useOverlay` (see
 * `useKanbanCardActions`) so it mounts at the UApp root and works from chat
 * widgets as well as the board.
 */
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'

defineProps<{
  title: string
}>()

// archive.kanban soft-deletes into .arch/ (main's kanban:deleteCard), so the
// copy must not promise a permanent delete when it isn't one.
const settingsStore = useSettingsStore()
const archive = computed(() => settingsStore.get('archive.kanban'))

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()
</script>
