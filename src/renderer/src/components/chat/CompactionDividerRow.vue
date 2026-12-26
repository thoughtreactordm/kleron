<template>
  <!-- A context compaction (spec-chat-compaction CC3, §6.2): a hairline that
       says how much the context shrank; a summary, when there is one, folds
       out beneath it. Save to Wiki distills the chat up to here (CC8). -->
  <div :class="inReply ? 'py-1' : 'chat-msg-root px-4 py-2'">
    <USeparator :ui="{ border: 'border-default', container: 'mx-2 gap-0.5' }">
      <UButton
        v-if="part.summary"
        icon="i-tabler-fold"
        color="neutral"
        variant="ghost"
        size="xs"
        :trailing-icon="open ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
        :aria-expanded="open"
        class="text-xs text-muted tabular-nums"
        @click="open = !open"
      >
        {{ label }}
      </UButton>
      <span
        v-else
        class="flex items-center gap-1.5 text-xs text-muted tabular-nums"
      >
        <UIcon
          name="i-tabler-fold"
          class="size-3.5 text-dimmed"
        />
        {{ label }}
      </span>
      <IconButton
        v-if="canDistill"
        label="Save to Wiki"
        icon="i-tabler-book-upload"
        color="neutral"
        variant="ghost"
        size="xs"
        class="text-dimmed"
        @click="saveToWiki"
      />
    </USeparator>
    <UCollapsible
      v-if="part.summary"
      v-model:open="open"
    >
      <template #content>
        <div class="mx-auto mt-2 flex max-w-prose flex-col gap-2">
          <template v-if="editing">
            <UTextarea
              v-model="draft"
              autoresize
              autofocus
              :rows="4"
              :maxrows="16"
              :disabled="saving"
              aria-label="Checkpoint summary"
              class="w-full"
              @keydown.esc.stop="cancelEdit"
              @keydown.meta.enter="saveEdit"
              @keydown.ctrl.enter="saveEdit"
            />
            <div class="flex justify-end gap-1.5">
              <UButton
                label="Cancel"
                color="neutral"
                variant="ghost"
                size="xs"
                :disabled="saving"
                @click="cancelEdit"
              />
              <UButton
                label="Save"
                size="xs"
                :loading="saving"
                :disabled="!draft.trim() || draft.trim() === part.summary"
                @click="saveEdit"
              />
            </div>
          </template>
          <template v-else>
            <p class="type-supporting whitespace-pre-wrap text-muted">
              {{ part.summary }}
            </p>
            <UButton
              v-if="canEdit"
              label="Edit summary"
              icon="i-tabler-pencil"
              color="neutral"
              variant="ghost"
              size="xs"
              class="self-start text-dimmed"
              @click="startEdit"
            />
          </template>
        </div>
      </template>
    </UCollapsible>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { CompactionDividerPart } from '@shared/chat'
import IconButton from '@renderer/components/shared/IconButton.vue'
import { compactionLabel } from '@renderer/utils/compaction'
import { notifyError } from '@renderer/utils/notifyError'
import { errorMessage } from '@shared/errorStrategy'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useChatDistill } from '@renderer/composables/useChatDistill'
import { useChatStore } from '@renderer/stores/chat'

const props = defineProps<{
  part: CompactionDividerPart
  messageId: string
  /** Drawn inside the reply it interrupted rather than as a row of its own. */
  inReply?: boolean
}>()

const open = ref(false)
const label = computed(() => compactionLabel(props.part))

const { conversationId } = useChatConversation()
const { wikiAvailable, distillToWiki } = useChatDistill()
const canDistill = computed(() => !!conversationId.value && wikiAvailable())

// Kleron's own HTTP/Ollama checkpoints are editable; the next turn replays the edit (CC6).
const chat = useChatStore()
const canEdit = computed(
  () => !!props.part.editable && !!props.part.checkpointId && !!conversationId.value
)
const editing = ref(false)
const saving = ref(false)
const draft = ref('')

function startEdit(): void {
  draft.value = props.part.summary ?? ''
  editing.value = true
}

function cancelEdit(): void {
  if (saving.value) return
  editing.value = false
}

async function saveEdit(): Promise<void> {
  const id = conversationId.value
  const checkpointId = props.part.checkpointId
  const text = draft.value.trim()
  if (!id || !checkpointId || !text || saving.value) return
  if (text === props.part.summary) {
    editing.value = false
    return
  }
  saving.value = true
  try {
    await chat.editCompactionSummary(id, props.messageId, checkpointId, text)
    editing.value = false
  } catch (err) {
    notifyError({
      title: "Couldn't save the summary",
      error: err,
      description: `${errorMessage(err)} Your edit is still in the box: save again, or cancel to keep the old summary.`,
      actions: [{ label: 'Retry', icon: 'i-tabler-rotate-clockwise', onClick: saveEdit }]
    })
  } finally {
    saving.value = false
  }
}

function saveToWiki(): void {
  const id = conversationId.value
  if (!id) return
  distillToWiki({
    conversationId: id,
    dividerMessageId: props.messageId,
    ...(props.part.id && { dividerId: props.part.id }),
    ...(props.part.checkpointId && { checkpointId: props.part.checkpointId })
  }).catch((err) => notifyError({ title: "Couldn't distill to Wiki", error: err }))
}
</script>
