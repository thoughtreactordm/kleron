<template>
  <UModal title="Clear run history?">
    <template #body>
      <p class="text-sm text-default">
        Remove <strong>{{ count }} {{ count === 1 ? 'run' : 'runs' }}</strong> from Agents history?
        The chats are kept.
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
          label="Clear history"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Clear-history confirm (D13). Opened through `useOverlay` (see
 * `useClearRunHistory`) so the palette command works without the Agents panel.
 */
defineProps<{
  count: number
}>()

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()
</script>
