<template>
  <UModal title="Discard this run?">
    <template #body>
      <div class="space-y-2 text-sm text-default">
        <p v-if="branch">
          This deletes <code>{{ branch }}</code>
          <template v-if="commits">
            and its {{ commits }} {{ commits === 1 ? 'commit' : 'commits' }}</template
          >
          from the Familiar worktree, unbinds its card and expires its pending approvals.
        </p>
        <p v-else>This takes the run out of the inbox and expires its pending approvals.</p>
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
          label="Discard"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/** Discard confirm for a stopped Familiar run, opened through `useOverlay`. */
defineProps<{
  branch?: string
  commits: number
}>()

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()
</script>
