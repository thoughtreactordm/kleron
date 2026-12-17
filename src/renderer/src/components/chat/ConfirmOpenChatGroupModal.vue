<template>
  <UModal
    title="Open all chats in group?"
    @update:open="(v) => !v && emit('close', false)"
  >
    <template #body>
      <p class="text-sm text-default">
        Open <strong>{{ count }} chats</strong> from <strong>{{ groupName }}</strong> in one tab
        group?
      </p>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close', false)"
        />
        <UButton
          color="primary"
          label="Open all"
          @click="emit('close', true)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
/**
 * Confirmation gate before opening a large chat group (> 8 chats) in one
 * tabbed panel group (WS57-2, spec-agents-panel-3 §5).
 */
defineProps<{
  count: number
  groupName: string
}>()

const emit = defineEmits<{
  close: [confirmed: boolean]
}>()
</script>
