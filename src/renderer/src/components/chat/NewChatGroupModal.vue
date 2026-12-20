<template>
  <UModal
    title="New chat group"
    description="Group related chats so they stay organized and co-dock together."
    @update:open="(v) => !v && emit('close', null)"
  >
    <template #body>
      <form
        id="new-chat-group-form"
        class="space-y-4"
        @submit.prevent="submit"
      >
        <!-- Name input + live group badge preview -->
        <div class="space-y-2">
          <UInput
            v-model="name"
            autofocus
            placeholder="Group name…"
            aria-label="Group name"
            class="w-full"
          />

          <div
            :class="[
              'flex min-h-7 items-center gap-2 rounded-md border border-default/60 px-2.5 py-1',
              previewGradientClass
            ]"
            data-new-chat-group-preview
          >
            <span
              v-if="iconKind === 'emoji'"
              class="text-base leading-none"
              aria-hidden="true"
            >
              {{ iconValue }}
            </span>
            <UIcon
              v-else
              :name="iconValue || DEFAULT_CHAT_GROUP_ICON"
              :class="['size-4 shrink-0', previewIconColorClass]"
              aria-hidden="true"
            />
            <span
              :class="[
                'min-w-0 truncate type-section-label [text-box-trim:trim-both] [text-box-edge:cap_alphabetic]',
                previewLabelColorClass
              ]"
            >
              {{ name.trim() || 'Group preview' }}
            </span>
          </div>
        </div>

        <!-- Shared icon, emoji, and accent color picker surface -->
        <ChatGroupIconPicker
          inline
          :icon-kind="iconKind"
          :icon-value="iconValue"
          :color="color"
          @select="onIconSelect"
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
import { computed, ref } from 'vue'
import type { ChatGroupColor, ChatGroupIconKind } from '@shared/chatDb'
import { DEFAULT_CHAT_GROUP_ICON, chatGroupColorMeta } from '@renderer/utils/chatGroupPresentation'
import ChatGroupIconPicker, { type ChatGroupIconSelection } from './ChatGroupIconPicker.vue'

export interface NewChatGroupResult {
  name: string
  iconKind: ChatGroupIconKind
  iconValue: string
  color: ChatGroupColor | null
}

/**
 * Prompt for a new chat group's name, icon/emoji, and accent color.
 */
const emit = defineEmits<{
  close: [result: NewChatGroupResult | null]
}>()

const name = ref('')
const iconKind = ref<ChatGroupIconKind>('tabler')
const iconValue = ref<string>(DEFAULT_CHAT_GROUP_ICON)
const color = ref<ChatGroupColor | null>(null)

const colorMeta = computed(() => chatGroupColorMeta(color.value))
const previewIconColorClass = computed(() => colorMeta.value?.textClass ?? 'text-muted')
const previewGradientClass = computed(() => colorMeta.value?.headerGradientClass ?? null)
const previewLabelColorClass = computed(() => colorMeta.value?.headerLabelClass ?? 'text-dimmed')

function onIconSelect(selection: ChatGroupIconSelection): void {
  iconKind.value = selection.iconKind
  iconValue.value = selection.iconValue
  color.value = selection.color
}

function submit(): void {
  const trimmed = name.value.trim()
  if (!trimmed) return
  emit('close', {
    name: trimmed,
    iconKind: iconKind.value,
    iconValue: iconValue.value,
    color: color.value
  })
}
</script>
