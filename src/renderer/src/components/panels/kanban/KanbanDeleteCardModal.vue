<template>
  <UModal title="Delete card?">
    <template #body>
      <p class="text-sm text-default">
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
defineProps<{
  title: string
}>()

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()
</script>
