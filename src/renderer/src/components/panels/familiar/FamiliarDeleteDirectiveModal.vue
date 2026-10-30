<template>
  <UModal :title="`Delete ${name}?`">
    <template #body>
      <div class="space-y-2 text-sm text-default">
        <p>
          This deletes the mandate's brief, schedule and overrides. Its finished runs stay in the
          Runs tab.
        </p>
        <p class="text-muted">This can't be undone.</p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          color="neutral"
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
/** Delete confirm for a Familiar directive (a mandate in the UI), opened through `useOverlay`. */
defineProps<{
  name: string
}>()

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()
</script>
