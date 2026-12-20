<template>
  <!-- Inline quick-reply action chips for open Familiar asks in a thread
       (spec-familiar-conversational-feed CF5). Disappears automatically once
       the ask is resolved via squadStatus.actOnAsk / actOnAsks. -->
  <div
    v-if="asks.length"
    class="flex flex-col gap-1.5 pt-0.5"
  >
    <!-- Compact detail preview for single asks -->
    <template v-if="single">
      <blockquote
        v-if="quote"
        class="line-clamp-3 max-w-xl border-s-2 border-default ps-2 text-xs whitespace-pre-line text-muted"
      >
        {{ quote }}
      </blockquote>
      <SquadDocEditPreview
        v-else-if="single.ask.kind === 'doc-edit'"
        :ask="single.ask"
        :familiar-name="single.familiar?.name"
        show-heading
        class="max-w-xl"
      />
      <span
        v-if="single.ask.kind === 'delete'"
        class="max-w-xl truncate font-mono text-xs text-muted"
        >{{ single.ask.target }}</span
      >
      <p
        v-if="single.error"
        class="text-xs text-error"
      >
        {{ single.error }}
      </p>
    </template>

    <!-- Action chips -->
    <div class="flex flex-wrap items-center gap-1.5">
      <!-- Coalesced batch of asks -->
      <template v-if="batchCopy">
        <UButton
          :icon="batchCopy.doIcon"
          :label="batchCopy.doAll(asks.length)"
          size="xs"
          :color="batchCopy.doColor"
          variant="soft"
          :loading="busy === 'do'"
          :disabled="!!busy"
          @click="actBatch('do', batchCopy.doAll(asks.length))"
        />
        <UButton
          :label="batchCopy.dismissAll"
          size="xs"
          color="neutral"
          variant="ghost"
          :loading="busy === 'dismiss'"
          :disabled="!!busy"
          @click="actBatch('dismiss', batchCopy.dismissAll)"
        />
      </template>

      <!-- Single ask chips -->
      <template v-else-if="single">
        <template v-if="single.ask.kind === 'post'">
          <UButton
            icon="i-tabler-send"
            label="Send"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="sendPost(single)"
          />
          <UButton
            label="Dismiss"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="actSingle(single, 'dismiss', 'Dismiss')"
          />
        </template>

        <template v-else-if="single.ask.kind === 'delete'">
          <UButton
            icon="i-tabler-trash"
            label="Delete"
            size="xs"
            color="error"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="actSingle(single, 'do', 'Delete')"
          />
          <UButton
            label="Keep"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="actSingle(single, 'dismiss', 'Keep')"
          />
        </template>

        <template v-else-if="single.ask.kind === 'spend'">
          <UButton
            icon="i-tabler-check"
            label="Allow once"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="actSingle(single, 'do', 'Allow once')"
          />
          <UButton
            label="Wait"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="actSingle(single, 'dismiss', 'Wait')"
          />
        </template>

        <template v-else-if="single.ask.kind === 'handoff'">
          <UButton
            icon="i-tabler-file-plus"
            label="File it"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="actSingle(single, 'do', 'File it')"
          />
          <UButton
            label="Dismiss"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="actSingle(single, 'dismiss', 'Dismiss')"
          />
        </template>

        <template v-else-if="single.ask.kind === 'doc-edit'">
          <UButton
            icon="i-tabler-check"
            :label="single.ask.target === 'you' ? 'Update About you' : 'Apply to playbook'"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="
              actSingle(
                single,
                'do',
                single.ask.target === 'you' ? 'Update About you' : 'Apply to playbook'
              )
            "
          />
          <UButton
            label="Dismiss"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="actSingle(single, 'dismiss', 'Dismiss')"
          />
        </template>

        <template v-else-if="single.ask.kind === 'memory'">
          <UButton
            :icon="single.ask.op === 'retire' ? 'i-tabler-eraser' : 'i-tabler-check'"
            :label="single.ask.op === 'retire' ? 'Forget it' : 'Keep it'"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'do'"
            :disabled="!!busy"
            @click="actSingle(single, 'do', single.ask.op === 'retire' ? 'Forget it' : 'Keep it')"
          />
          <UButton
            label="Dismiss"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="actSingle(single, 'dismiss', 'Dismiss')"
          />
        </template>

        <template v-else-if="single.ask.kind === 'stuck' && single.job?.state === 'stuck'">
          <UButton
            v-if="single.job.chatId"
            icon="i-tabler-hand-stop"
            label="Take over"
            size="xs"
            color="primary"
            variant="soft"
            :loading="busy === 'take-over'"
            :disabled="!!busy"
            @click="takeOverJob(single)"
          />
          <UButton
            v-if="!single.job.cardId"
            label="Dismiss"
            size="xs"
            color="neutral"
            variant="ghost"
            :loading="busy === 'dismiss'"
            :disabled="!!busy"
            @click="actSingle(single, 'do', 'Dismiss')"
          />
        </template>

        <UButton
          v-else-if="single.ask.kind === 'stuck'"
          icon="i-tabler-check"
          label="Got it"
          size="xs"
          color="neutral"
          variant="soft"
          :loading="busy === 'do'"
          :disabled="!!busy"
          @click="actSingle(single, 'do', 'Got it')"
        />

        <UButton
          v-else
          label="Dismiss"
          size="xs"
          color="neutral"
          variant="ghost"
          :loading="busy === 'dismiss'"
          :disabled="!!busy"
          @click="actSingle(single, 'dismiss', 'Dismiss')"
        />
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { askSubKind, batchActionCopy } from '@shared/familiar/squadAskBatch'
import type { SquadAskView, SquadJobLine } from '@shared/familiar/squadThread'
import { useBusyAction } from '@renderer/composables/useBusyAction'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useChatStore } from '@renderer/stores/chat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import type { ChatMessage } from '@renderer/types'
import { notifyError } from '@renderer/utils/notifyError'
import SquadDocEditPreview from './SquadDocEditPreview.vue'

const props = defineProps<{
  asks: SquadAskView[]
  line?: SquadJobLine
}>()

const squadStatus = useSquadStatusStore()
const squadThreads = useSquadThreads()
const chatStore = useChatStore()
const { conversationId } = useChatConversation()
const { busy, run } = useBusyAction()

const single = computed(() => (props.asks.length === 1 ? props.asks[0] : null))

const batchCopy = computed(() => {
  if (props.asks.length <= 1) return null
  const first = props.asks[0]
  return batchActionCopy(first.ask.kind, askSubKind(first.ask))
})

const quote = computed(() => {
  const a = single.value?.ask
  if (!a) return null
  if (a.kind === 'memory') return a.entry.body ?? null
  return a.kind === 'post' ? a.draft : a.kind === 'handoff' ? a.body : null
})

const VERB: Record<string, string> = {
  post: 'send that',
  delete: 'delete that',
  spend: 'allow that spend',
  stuck: 'dismiss that',
  handoff: 'file that card',
  'doc-edit': 'apply that edit',
  memory: 'save that memory'
}

const answerContext = computed(() => {
  const fromLine = props.line?.title?.trim() || props.line?.note?.trim()
  if (fromLine) return `Answered ${fromLine}`
  const first = props.asks[0]?.ask
  if (first?.kind === 'doc-edit') return `Answered ${first.summary}`
  return `Answered ${props.asks[0]?.label || 'ask'}`
})

async function recordAnswer(
  askId: string,
  action: 'do' | 'dismiss' | 'take-over',
  choiceLabel: string
): Promise<void> {
  const convId = conversationId.value
  if (!convId) return
  const msg: ChatMessage = {
    id: crypto.randomUUID(),
    role: 'user',
    content: choiceLabel,
    timestamp: new Date().toISOString(),
    parts: [
      {
        type: 'squad-ask-answer',
        askId,
        action,
        context: answerContext.value
      }
    ]
  }
  chatStore.addMessageTo(convId, msg)
  try {
    await chatStore.persistMessage(convId, msg)
  } catch (error) {
    notifyError({ title: "Couldn't save your answer to the thread", error })
  }
}

async function actSingle(
  ask: SquadAskView,
  action: 'do' | 'dismiss',
  choiceLabel: string
): Promise<void> {
  const what = action === 'dismiss' ? 'dismiss that' : (VERB[ask.ask.kind] ?? 'do that')
  const ok = await run(action, `Couldn't ${what}`, () => squadStatus.actOnAsk(ask.id, action))
  if (ok) await recordAnswer(ask.id, action, choiceLabel)
}

async function sendPost(ask: SquadAskView): Promise<void> {
  if (ask.ask.kind !== 'post') return
  const text = ask.ask.draft
  busy.value = 'do'
  try {
    await squadStatus.actOnAsk(ask.id, 'do')
    await recordAnswer(ask.id, 'do', 'Send')
  } catch (error) {
    // A target Kleron can't send to (an email, a channel) is sent by hand.
    notifyError({
      title: "Couldn't send that",
      error,
      actions: [
        {
          label: 'Copy draft',
          icon: 'i-tabler-copy',
          onClick: () => {
            navigator.clipboard
              .writeText(text)
              .catch((err) => notifyError({ title: "Couldn't copy the draft", error: err }))
          }
        }
      ]
    })
  } finally {
    busy.value = null
  }
}

async function takeOverJob(ask: SquadAskView): Promise<void> {
  const job = ask.job
  if (!job) return
  const ok = await run('take-over', "Couldn't take over this job", () =>
    squadStatus.takeOver(job.id)
  )
  if (!ok) return
  await recordAnswer(ask.id, 'take-over', 'Take over')
  if (job.chatId && ask.spaceId) {
    // openJobChat reports its own failures.
    await squadThreads.openJobChat(ask.spaceId, job.chatId)
  }
}

async function actBatch(action: 'do' | 'dismiss', choiceLabel: string): Promise<void> {
  const ids = props.asks.map((a) => a.id)
  const firstId = ids[0]
  if (!firstId) return
  busy.value = action
  try {
    const res = await squadStatus.actOnAsks(ids, action)
    if (res.succeeded.length > 0) {
      await recordAnswer(firstId, action, choiceLabel)
    }
    if (res.failed.length > 0) {
      notifyError({
        title: `Couldn't finish ${res.failed.length} of ${ids.length} items`,
        error: new Error(res.failed[0].error)
      })
    }
  } catch (error) {
    notifyError({
      title: action === 'dismiss' ? "Couldn't dismiss those" : "Couldn't finish those",
      error
    })
  } finally {
    busy.value = null
  }
}
</script>
