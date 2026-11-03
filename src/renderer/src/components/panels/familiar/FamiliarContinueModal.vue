<template>
  <UModal title="Continue this run in chat?">
    <template #body>
      <div class="space-y-2 text-sm text-default">
        <p>
          This run has {{ approvals.length }} pending
          {{ approvals.length === 1 ? 'approval' : 'approvals' }}. Continuing in chat expires
          {{ approvals.length === 1 ? 'it' : 'them' }}, so none can resume {{ name }} behind your
          chat:
        </p>
        <ul class="list-disc space-y-1 pl-5 text-muted">
          <li
            v-for="summary in approvals"
            :key="summary"
          >
            {{ summary }}
          </li>
        </ul>
        <p class="text-muted">The chat lists them, so you can do them yourself.</p>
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
          label="Continue in chat"
          icon="i-lucide-messages-square"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/** Continue-in-chat confirm for a run with pending approvals, opened through `useOverlay`. */
defineProps<{
  name: string
  approvals: string[]
}>()

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()
</script>
