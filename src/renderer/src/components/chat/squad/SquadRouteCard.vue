<template>
  <div class="flex max-w-2xl flex-col gap-2 rounded-lg border border-default bg-muted px-3 py-2">
    <!-- Jev wasn't sure: you pick who takes it -->
    <template v-if="'options' in outcome">
      <p class="type-supporting text-muted">Who should take this?</p>
      <div class="flex flex-wrap gap-2">
        <UButton
          v-for="f in optionRefs"
          :key="f.id"
          :label="f.name"
          color="neutral"
          variant="outline"
          size="sm"
          :loading="picking === f.id"
          :disabled="!!picking"
          @click="pick(f.id)"
        >
          <template #leading>
            <FamiliarAvatar
              :look="squadLook(f)"
              expression="idle"
              :size="18"
            />
          </template>
        </UButton>
      </div>
    </template>

    <p
      v-else-if="'error' in outcome"
      class="type-supporting text-error"
    >
      Not passed on: {{ outcome.error }}
    </p>

    <template v-else>
      <div class="flex items-center gap-2">
        <FamiliarAvatar
          v-if="familiar"
          :look="squadLook(familiar)"
          :expression="replying ? 'working' : 'idle'"
          :size="24"
        />
        <span class="type-item-title text-highlighted">{{ name }}</span>
        <span
          v-if="byLabel"
          class="type-supporting text-dimmed"
          >{{ byLabel }}</span
        >
        <span class="flex-1" />
        <UButton
          v-if="outcome.steered"
          label="Open job chat"
          icon="i-lucide-arrow-up-right"
          variant="ghost"
          color="neutral"
          size="xs"
          @click="openJob"
        />
        <UButton
          label="Open thread"
          icon="i-lucide-arrow-up-right"
          variant="ghost"
          color="neutral"
          size="xs"
          @click="squad.openThread(outcome.familiar)"
        />
      </div>
      <p
        v-if="outcome.steered"
        class="type-supporting text-muted"
      >
        Sent to its running job, “{{ outcome.steered.title }}”.
      </p>
      <!-- eslint-disable vue/no-v-html -- renderMarkdown, as the thread renders the same reply -->
      <div
        v-else-if="replyHtml"
        class="chat-markdown max-h-40 overflow-hidden text-sm leading-relaxed mask-b-from-70%"
        v-html="replyHtml"
      />
      <!-- eslint-enable vue/no-v-html -->
      <p
        v-else
        class="type-supporting flex items-center gap-1.5 text-muted"
      >
        <UIcon
          v-if="replying"
          name="i-lucide-loader-circle"
          class="size-3.5 animate-spin"
        />
        {{ replying ? 'Answering in its thread…' : 'Sent to its thread.' }}
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * A message the Hub chat sent to the squad (WS37-8, spec-familiar-squad R12):
 * who took it, and their reply, read live from the Familiar's thread. When
 * Jev wasn't sure, you pick between the two best, and the message goes then.
 * The reply names the Familiar that answered.
 */
import { computed, ref, watch } from 'vue'
import type { FamiliarId, SquadFamiliarRef } from '@shared/familiar/squad'
import type { SquadRouteOutcome } from '@shared/familiar/squadThread'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useChatStore } from '@renderer/stores/chat'
import { renderMarkdown } from '@renderer/utils/markdown'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{ text: string; outcome: SquadRouteOutcome }>()

const squad = useSquadThreads()
const chat = useChatStore()

/** A pick made here replaces the options until the chat reloads. */
const picked = ref<SquadRouteOutcome | null>(null)
const outcome = computed(() => picked.value ?? props.outcome)

/** The two to pick from. One that left the squad since still shows, by its id. */
const optionRefs = computed((): SquadFamiliarRef[] => {
  const o = outcome.value
  if (!('options' in o)) return []
  return o.options.map(
    (id) => squad.entry(id) ?? { id, name: id, avatar: { species: 'frog', color: 'slate' } }
  )
})

const familiar = computed(() => {
  const o = outcome.value
  return 'familiar' in o ? squad.entry(o.familiar) : undefined
})

const name = computed(() => {
  const o = outcome.value
  return 'familiar' in o ? squad.nameOf(o.familiar) : ''
})

const byLabel = computed(() => {
  const o = outcome.value
  if (!('by' in o)) return ''
  return o.by === 'jev' ? 'routed by Jev' : o.by === 'sole' ? 'the only Familiar on' : ''
})

const threadId = computed(() => {
  const o = outcome.value
  return 'threadId' in o ? o.threadId : null
})

// The reply lives in the thread: load it so it can be read here.
watch(
  threadId,
  (id) => {
    if (id) {
      chat.hydrateConversation(id).catch((err: unknown) => {
        console.warn('[squad:route-card] could not load the thread reply', err, { threadId: id })
      })
    }
  },
  { immediate: true }
)

/** The Familiar's first reply after your message. */
const reply = computed(() => {
  const o = outcome.value
  if (!('messageId' in o) || o.steered) return null
  const messages = chat.getMessagesFor(o.threadId)
  const at = messages.findIndex((m) => m.id === o.messageId)
  if (at === -1) return null
  return (
    messages.slice(at + 1).find((m) => m.role === 'agent' && m.content.trim() && !m.streaming)
      ?.content ?? null
  )
})

const replyHtml = computed(() => (reply.value ? renderMarkdown(reply.value) : ''))

const replying = computed(() => !!threadId.value && chat.isStreamingFor(threadId.value))

const picking = ref<FamiliarId | null>(null)

async function pick(id: FamiliarId): Promise<void> {
  picking.value = id
  try {
    picked.value = await squad.deliver(props.text, id, 'name')
  } catch (err) {
    notifyError({ title: `Couldn't send it to ${squad.nameOf(id)}`, error: err })
  } finally {
    picking.value = null
  }
}

function openJob(): Promise<void> | undefined {
  const o = outcome.value
  if (!('steered' in o) || !o.steered) return
  // openJobChat reports its own failures.
  return squad.openJobChat(o.steered.spaceId, o.steered.chatId)
}
</script>
