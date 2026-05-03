<template>
  <UModal
    :open="open"
    :prevent-close="true"
    title="Switch agent?"
    @update:open="$emit('update:open', $event)"
  >
    <template #body>
      <p class="text-sm text-default">
        This conversation has an active
        <span class="font-semibold">{{ currentAgentLabel }}</span> resume session. Switching to a
        different agent will break the session chain — the new agent won't have access to prior
        context.
      </p>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          label="Cancel"
          @click="$emit('cancel')"
        />
        <UButton
          color="warning"
          label="Switch anyway"
          @click="$emit('confirm')"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
defineProps<{
  open: boolean
  currentAgentLabel: string
}>()

defineEmits<{
  confirm: []
  cancel: []
  'update:open': [value: boolean]
}>()
</script>
