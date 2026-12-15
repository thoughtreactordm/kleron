<template>
  <UBadge
    :color="colorMeta?.semantic ?? 'neutral'"
    variant="subtle"
    size="xs"
    data-chat-group-pill
    :data-chat-group-id="group.id"
    class="inline-flex max-w-32 items-center gap-1"
  >
    <span
      v-if="group.iconKind === 'emoji'"
      class="shrink-0 text-[11px] leading-none"
      aria-hidden="true"
      data-chat-group-pill-emoji
    >
      {{ group.iconValue }}
    </span>
    <UIcon
      v-else
      :name="group.iconValue || DEFAULT_CHAT_GROUP_ICON"
      class="size-3 shrink-0"
      aria-hidden="true"
      data-chat-group-pill-icon
    />
    <span class="min-w-0 truncate">{{ group.name }}</span>
  </UBadge>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ChatGroup } from '@shared/chatDb'
import { DEFAULT_CHAT_GROUP_ICON, chatGroupColorMeta } from '@renderer/utils/chatGroupPresentation'

const props = defineProps<{
  group: ChatGroup
}>()

const colorMeta = computed(() => chatGroupColorMeta(props.group.color))
</script>
