<template>
  <UModal
    title="Open chat group"
    description="Choose a group to open its chats into one tabbed panel group."
    @update:open="(v) => !v && emit('close', null)"
  >
    <template #body>
      <div class="space-y-1">
        <UButton
          v-for="item in groups"
          :key="item.group.id"
          variant="ghost"
          color="neutral"
          class="w-full justify-start"
          @click="emit('close', item.group)"
        >
          <span class="flex min-w-0 flex-1 items-center gap-2 text-left">
            <span
              v-if="item.group.iconKind === 'emoji' && item.group.iconValue"
              class="shrink-0 text-sm leading-none"
            >
              {{ item.group.iconValue }}
            </span>
            <UIcon
              v-else
              :name="item.group.iconValue || 'i-tabler-folder'"
              class="size-4 shrink-0 text-muted"
            />
            <span class="min-w-0 flex-1 truncate text-sm text-default">{{ item.group.name }}</span>
            <UBadge
              color="neutral"
              variant="subtle"
              :label="`${item.count} ${item.count === 1 ? 'chat' : 'chats'}`"
              class="shrink-0"
            />
          </span>
        </UButton>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="emit('close', null)"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import type { ChatGroup } from '@shared/chatDb'

export interface OpenChatGroupItem {
  group: ChatGroup
  count: number
}

/**
 * Group picker opened by the `Chat: Open Group…` command palette entry (WS57-2).
 */
defineProps<{
  groups: OpenChatGroupItem[]
}>()

const emit = defineEmits<{
  close: [group: ChatGroup | null]
}>()
</script>
