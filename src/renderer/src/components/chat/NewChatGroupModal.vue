<template>
  <UModal
    title="New chat group"
    description="Group related chats so they stay organized and co-dock together."
    @update:open="(v) => !v && emit('close', null)"
  >
    <template #body>
      <form
        id="new-chat-group-form"
        @submit.prevent="submit"
      >
        <UInput
          v-model="name"
          autofocus
          placeholder="Group name…"
          class="w-full"
        />
      </form>
    </template>
    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="emit('close', null)"
        />
        <UButton
          type="submit"
          form="new-chat-group-form"
          color="primary"
          label="Create group"
          :disabled="!name.trim()"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref } from 'vue'

/**
 * Prompt for a new chat group name (WS57-2, `Chat: New Group` palette command).
 */
const emit = defineEmits<{
  close: [name: string | null]
}>()

const name = ref('')

function submit(): void {
  const trimmed = name.value.trim()
  if (!trimmed) return
  emit('close', trimmed)
}
</script>
