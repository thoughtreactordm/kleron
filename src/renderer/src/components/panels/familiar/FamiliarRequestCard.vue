<template>
  <FamiliarMessage
    :id="card.id"
    :text="voice.text"
    :note="open || briefOnly ? '' : voice.note"
    :at="latest.at"
    :lead="lead"
    :expression="cardExpression(card)"
  >
    <!-- Collapsed: what you asked, and what the latest turn did; the brief's request shows the brief -->
    <template v-if="!open">
      <FamiliarBriefBody
        v-if="briefOnly && digestBrief"
        :brief="digestBrief"
        class="mt-1"
      />
      <p
        v-else-if="!opened || card.run"
        class="mt-0.5 line-clamp-1 text-sm text-muted"
      >
        <span class="font-medium">{{ askLabel }}</span>
        {{ askText }}
      </p>
      <FamiliarSupervisorActions
        v-if="latestActions.length"
        :actions="latestActions"
      />
      <FamiliarAttachments :attachments="attachments" />
    </template>

    <!-- Where it was filed, what it was pinned to when you asked; open, its context shows on your bubble -->
    <div
      v-if="scheduledAt || fromChat || filing || pins.length || (!open && contextPins.length)"
      class="mt-1.5 flex flex-wrap gap-1.5"
    >
      <!-- A deferred request (spec-familiar-p3 §4.2): when its first turn starts -->
      <UBadge
        v-if="scheduledAt"
        icon="i-lucide-alarm-clock"
        :label="`Starts ${describeSlot(scheduledAt)}`"
        color="info"
        variant="subtle"
        size="sm"
      />
      <!-- A chat's hand-off (§4.8): back to the chat that sent it -->
      <UTooltip
        v-if="fromChat"
        text="Show the chat"
      >
        <UButton
          :label="`from ${fromChat.title}`"
          icon="i-lucide-messages-square"
          color="neutral"
          variant="soft"
          size="xs"
          class="max-w-56"
          :ui="{ label: 'truncate' }"
          @click="showChat(fromChat.id)"
        />
      </UTooltip>
      <FamiliarFilingBadge
        v-if="filing"
        :card="card"
        :filing="filing"
      />
      <UBadge
        v-for="pin in pins"
        :key="`${pin.kind}:${pin.id}`"
        :icon="PIN_ICON[pin.kind]"
        :label="pin.label"
        color="neutral"
        variant="soft"
        size="sm"
      />
      <template v-if="!open">
        <UBadge
          v-for="(pin, index) in contextPins"
          :key="`context:${index}`"
          :icon="CONTEXT_CARD_ICONS[pin.type]"
          :label="pin.title"
          color="neutral"
          variant="outline"
          size="sm"
        />
      </template>
    </div>

    <!-- Expanded: the thread, the runs it started, and your reply -->
    <div
      v-if="open"
      class="mt-2 max-w-2xl space-y-2"
    >
      <UChatMessage
        v-for="entry in thread"
        :id="entry.key"
        :key="entry.key"
        :role="entry.mine ? 'user' : 'assistant'"
        :parts="[]"
        :side="entry.mine ? 'right' : 'left'"
        :variant="entry.mine ? 'soft' : 'naked'"
      >
        <template #content>
          <p class="type-supporting text-muted">
            {{ entry.who }} · <span class="tabular-nums">{{ clockTime(entry.at) }}</span>
          </p>
          <FamiliarBriefBody
            v-if="entry.brief"
            :brief="entry.brief"
          />
          <FamiliarMarkdown
            v-else
            :text="entry.text"
            class="chat-markdown text-sm break-words"
          />
          <!-- The context you pinned to the ask -->
          <div
            v-if="entry.context.length"
            class="mt-1.5 flex flex-wrap justify-end gap-1.5"
          >
            <UTooltip
              v-for="(pin, index) in entry.context"
              :key="index"
              :text="pin.path ?? pin.summary ?? CONTEXT_CARD_LABELS[pin.type]"
            >
              <UBadge
                :icon="CONTEXT_CARD_ICONS[pin.type]"
                :label="pin.title"
                color="neutral"
                variant="outline"
                size="sm"
                class="max-w-56"
                :ui="{ label: 'truncate' }"
              />
            </UTooltip>
          </div>
          <FamiliarSupervisorActions
            v-if="entry.actions.length"
            :actions="entry.actions"
          />
          <FamiliarAttachments :attachments="entry.attachments" />
        </template>
      </UChatMessage>

      <UChatPrompt
        ref="promptRef"
        v-model="reply"
        :rows="1"
        :maxrows="6"
        autoresize
        :placeholder="answering ? `${familiar.name} is answering…` : `Reply to ${familiar.name}…`"
        variant="outline"
        color="neutral"
        :ui="PROMPT_UI"
        @submit="send"
      >
        <template #trailing>
          <UTooltip :text="`Reply to ${familiar.name}`">
            <UChatPromptSubmit
              :disabled="!canSend"
              :variant="canSend ? 'solid' : 'ghost'"
              :color="canSend ? 'primary' : 'neutral'"
              size="sm"
              :aria-label="`Reply to ${familiar.name}`"
            />
          </UTooltip>
        </template>
      </UChatPrompt>
    </div>

    <template #actions>
      <UButton
        :label="open ? 'Collapse' : replyLabel"
        :icon="open ? 'i-lucide-chevrons-down-up' : 'i-lucide-message-square-reply'"
        color="neutral"
        variant="link"
        size="xs"
        class="p-0"
        :aria-expanded="open"
        @click="toggle"
      />
      <UButton
        v-if="scheduledAt"
        label="Cancel"
        icon="i-lucide-calendar-x"
        color="neutral"
        variant="link"
        size="xs"
        class="p-0"
        :loading="actions.isBusy(card.id)"
        @click="actions.cancelScheduled(card)"
      />
      <!-- The brief's request: the Brief tab, and Mark read to unpin it -->
      <template v-if="digestDay">
        <UButton
          label="Read brief"
          icon="i-lucide-newspaper"
          color="neutral"
          variant="link"
          size="xs"
          class="p-0"
          @click="readBrief"
        />
        <UButton
          v-if="card.pinned"
          label="Mark read"
          icon="i-lucide-check"
          color="neutral"
          variant="link"
          size="xs"
          class="p-0"
          @click="markRead"
        />
      </template>
      <span
        v-if="card.readAt == null && !open"
        class="size-2 rounded-full bg-primary"
        role="status"
        aria-label="Unread"
      />
      <template v-if="open">
        <UButton
          label="Continue in chat"
          icon="i-lucide-messages-square"
          color="neutral"
          variant="link"
          size="xs"
          class="p-0"
          :disabled="actions.isBusy(card.id)"
          @click="actions.continueRequestInChat(card)"
        />
      </template>
    </template>

    <!-- Details, as every card's: where it came from, and the runs it started that need nothing now
         (live ones follow as their own messages) -->
    <template #details>
      <FamiliarFacts :facts="facts" />
      <FamiliarDetailsSection
        v-if="event?.payload"
        label="Event"
      >
        <pre
          class="max-h-64 overflow-auto rounded-md bg-default p-2 font-mono text-xs text-default whitespace-pre-wrap break-all"
          >{{ event.payload }}</pre
        >
        <UButton
          v-if="event.url"
          label="Open on GitHub"
          trailing-icon="i-lucide-external-link"
          color="neutral"
          variant="link"
          size="xs"
          class="p-0"
          @click="openEventUrl(event.url)"
        />
      </FamiliarDetailsSection>
      <FamiliarDetailsSection
        v-if="runs.length"
        label="Runs it started"
      >
        <ul class="space-y-1">
          <FamiliarHistoryLine
            v-for="run in runs"
            :key="run.id"
            :at="run.updatedAt"
            :text="cardVoice(run, { goalLabel }).text"
            :run-id="run.runId"
          />
        </ul>
      </FamiliarDetailsSection>
    </template>

    <!-- The quieter controls, on hover -->
    <template #tools>
      <UTooltip text="Reply">
        <UButton
          icon="i-lucide-reply"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Reply"
          @click="openReply"
        />
      </UTooltip>
      <UTooltip text="Continue in chat">
        <UButton
          icon="i-lucide-messages-square"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Continue in chat"
          :disabled="actions.isBusy(card.id)"
          @click="actions.continueRequestInChat(card)"
        />
      </UTooltip>
      <UTooltip
        v-if="card.runId"
        text="Timeline"
      >
        <UButton
          icon="i-lucide-activity"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Timeline"
          @click="familiar.showRun(card.runId)"
        />
      </UTooltip>
    </template>
  </FamiliarMessage>
</template>

<script setup lang="ts">
/**
 * One request in the Summary feed (spec-familiar-sidekick SK2–SK4): your ask
 * and everything said about it since, as one message from Familiar that grows
 * in place. Collapsed, it wears the latest turn's face and words, what you
 * asked, its pins, how many messages it hides and an unread dot. Expanded, the thread
 * reads as chat bubbles (yours on the right), with the runs it started, an
 * inline reply box that continues the same session, Continue in chat and the
 * timeline. Runs it started that need you follow as their own messages
 * (FamiliarInbox nests them the way it nests a chain's step runs). A request
 * Kleron opened for a schedule (spec-familiar-p3 P1) starts with Kleron's
 * message, not yours; the brief's request shows the brief and stays pinned
 * until you mark it read. A deferred request (spec-familiar-p3 §4.2) shows
 * when it starts, with Cancel, until it does.
 */
import { computed, nextTick, ref } from 'vue'
import {
  STEER_MAX_CHARS,
  cardAttachments,
  type FamiliarAttachment,
  type FamiliarBrief,
  type FamiliarCardUpdate,
  type FamiliarFeedCard,
  type RequestContextPin,
  type RequestPin,
  type SupervisorAction
} from '@shared/familiar/types'
import { errorMessage } from '@shared/errorStrategy'
import { describeSlot } from '@shared/familiar/wallClock'
import { useChatStore } from '@renderer/stores/chat'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useLayoutStore } from '@renderer/stores/layout'
import { useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { notifyError } from '@renderer/utils/notifyError'
import { CONTEXT_CARD_ICONS, CONTEXT_CARD_LABELS } from '@renderer/utils/contextCardDisplay'
import FamiliarAttachments from './FamiliarAttachments.vue'
import FamiliarBriefBody from './FamiliarBriefBody.vue'
import FamiliarDetailsSection from './FamiliarDetailsSection.vue'
import FamiliarFacts from './FamiliarFacts.vue'
import FamiliarFilingBadge from './FamiliarFilingBadge.vue'
import FamiliarHistoryLine from './FamiliarHistoryLine.vue'
import FamiliarMessage from './FamiliarMessage.vue'
import FamiliarSupervisorActions from './FamiliarSupervisorActions.vue'
import { cardExpression } from './avatar/expression'
import { cardVoice } from './familiarVoice'
import { EVENT_SOURCE_META, requestAskText, type FamiliarFact } from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'
import FamiliarMarkdown from './FamiliarMarkdown.vue'

const props = withDefaults(
  defineProps<{
    card: FamiliarFeedCard
    /** Run cards this request started that need nothing now. */
    runs?: FamiliarFeedCard[]
    /** First of a run of Familiar's messages. */
    lead?: boolean
  }>(),
  { runs: () => [] }
)

const PIN_ICON: Readonly<Record<RequestPin['kind'], string>> = {
  run: 'i-lucide-activity',
  chain: 'i-lucide-link',
  directive: 'i-lucide-scroll-text',
  access: 'i-lucide-shield-half'
}
const PROMPT_UI = {
  root: 'gap-1.5 rounded-2xl px-3.5 py-1.5',
  base: 'pe-12 text-sm',
  trailing: 'items-center'
}

const familiar = useFamiliarStore()
const chat = useChatStore()
const actions = useFamiliarActions()
const { goalLabel, accessName } = useFamiliarLabels()

/** Inline expansion at every width (the spec's open question 1). */
const open = ref(false)
const reply = ref('')
const sending = ref(false)
const promptRef = ref<{ textareaRef: HTMLTextAreaElement | null } | null>(null)

const latest = computed(() => props.card.updates[props.card.updates.length - 1])
const voice = computed(() => cardVoice(props.card, { goalLabel }))
const pins = computed(() => props.card.request?.pins ?? [])
/** A legacy card filed before directives existed has no directive to show. */
const filing = computed(() =>
  props.card.request?.filing.directiveId ? props.card.request.filing : null
)
const contextPins = computed<RequestContextPin[]>(() => props.card.request?.context ?? [])
const askText = computed(() => requestAskText(props.card))

/** A deferred request still waiting for its start (§4.2): Cancel stops it starting. */
const scheduledAt = computed(() => props.card.scheduledAt ?? null)

/** Kleron opened it for a schedule (P1): the thread starts with Kleron's message. */
const opened = computed(() => !!props.card.request?.origin)
const askLabel = computed(() =>
  fromChat.value ? 'Handed over:' : opened.value ? 'Kleron:' : 'You asked:'
)
/** The brief's request (P2). */
const digestDay = computed(() => props.card.request?.digest?.day ?? null)
/** Today's brief on its request, whose page stands in for the first message. */
const digestBrief = computed<FamiliarBrief | null>(() =>
  digestDay.value && props.card.item?.kind === 'brief' ? props.card.item.brief : null
)
/** Nothing said on it since: collapsed, the brief is the whole message. */
const briefOnly = computed(
  () => !!digestBrief.value && props.card.updates.every((u) => u.author === 'host')
)

/** The chat a hand-off came from (§4.8), titled from the chat list. */
const fromChat = computed(() => {
  const request = props.card.request
  if (request?.source !== 'chat' || !request.conversationId) return null
  const id = request.conversationId
  return { id, title: chat.conversations.find((c) => c.id === id)?.title || 'a chat' }
})

async function showChat(conversationId: string): Promise<void> {
  try {
    await useLayoutStore().openConversationPanel(conversationId)
  } catch (error) {
    notifyError({
      title: "Couldn't show the chat",
      error,
      description: `${errorMessage(error)} It may have been deleted; find it in the chat list.`
    })
  }
}
/** Everything the thread carries (SK9), shown collapsed; open, each bubble shows its own. */
const attachments = computed(() => cardAttachments(props.card))

/** What the latest turn did, while it's the newest thing on the card. */
const latestActions = computed<SupervisorAction[]>(() =>
  latest.value.author === 'supervisor' ? (latest.value.actions ?? []) : []
)

/** Collapsed, the card shows your ask and the latest turn: count only what's between them. */
const replyLabel = computed(() => {
  const n = props.card.updates.length - 2
  if (n <= 0) return 'Reply'
  return `${n} more ${n === 1 ? 'message' : 'messages'}`
})

/** A turn is still on it: a reply waits until it answers. */
const answering = computed(() => {
  const state = props.card.run?.state
  return state === 'queued' || state === 'running' || state === 'waiting-approval'
})

const canSend = computed(
  () =>
    !sending.value &&
    !answering.value &&
    !!reply.value.trim() &&
    reply.value.length <= STEER_MAX_CHARS
)

interface ThreadEntry {
  key: string
  mine: boolean
  who: string
  at: number
  text: string
  actions: SupervisorAction[]
  /** On your ask: the context cards sent with it. */
  context: RequestContextPin[]
  attachments: FamiliarAttachment[]
  /** The brief's request: its page, shown in place of the first message's text. */
  brief?: FamiliarBrief
}

/** Who said it: you, Familiar, or Kleron noting something. A legacy card's first line is your ask. */
function entryOf(u: FamiliarCardUpdate, index: number): ThreadEntry {
  if (index === 0 && opened.value) {
    return {
      key: `${props.card.id}:${index}`,
      mine: false,
      who: 'Kleron',
      at: u.at,
      text: u.body ? `**${u.headline}**\n\n${u.body}` : u.headline,
      actions: [],
      context: [],
      attachments: u.attachments ?? [],
      ...(digestBrief.value && { brief: digestBrief.value })
    }
  }
  const mine = u.author === 'owner' || (index === 0 && u.author === 'host')
  // A chat's hand-off opens the thread in its agent's words, not yours.
  const handedOver = index === 0 && !!fromChat.value
  const who = handedOver
    ? fromChat.value!.title
    : mine
      ? 'You'
      : u.author === 'host'
        ? 'Kleron'
        : familiar.name
  const text = index === 0 ? askText.value : (u.body ?? u.headline)
  return {
    key: `${props.card.id}:${index}`,
    mine,
    who,
    at: u.at,
    text,
    actions: u.author === 'supervisor' ? (u.actions ?? []) : [],
    context: index === 0 ? contextPins.value : [],
    attachments: u.attachments ?? []
  }
}

const thread = computed(() => props.card.updates.map(entryOf))

/** Where the request came from, when, and how far the thread has gone. */
/** The event that opened it (spec-familiar-p3 §4.4); its payload shows behind Details. */
const event = computed(() => props.card.request?.origin?.event ?? null)

function openEventUrl(url: string): void {
  window.api.openExternal(url).catch((error) => {
    notifyError({
      title: "Couldn't open the event's page",
      error,
      description: `${errorMessage(error)} Copy the link from the request's first message instead.`
    })
  })
}

const facts = computed((): FamiliarFact[] => {
  const first = props.card.updates[0]
  const schedule = props.card.request?.origin?.schedule
  const from = fromChat.value
    ? `A chat agent, in ${fromChat.value.title}`
    : !opened.value
      ? 'You'
      : event.value
        ? `An event: ${EVENT_SOURCE_META[event.value.source]?.label ?? event.value.source}`
        : schedule?.catchUp
          ? 'A schedule, caught up after a missed slot'
          : schedule
            ? 'A schedule'
            : 'Kleron'
  const out: FamiliarFact[] = [
    { label: 'From', value: from },
    {
      label: opened.value ? 'Opened' : 'Asked',
      value: new Date(first.at).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      })
    },
    { label: 'Messages', value: String(props.card.updates.length) }
  ]
  if (event.value) {
    const count = event.value.count
    out.splice(1, 0, {
      label: 'Event',
      value: count && count > 1 ? `${count} events folded` : event.value.kind,
      mono: !count || count < 2
    })
  }
  if (scheduledAt.value) {
    out.splice(2, 0, {
      label: 'Starts',
      value: new Date(scheduledAt.value).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short'
      })
    })
  }
  const accessId = props.card.run?.accessId ?? props.card.accessId
  if (accessId) out.push({ label: 'Access', value: accessName(accessId) })
  return out
})

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function toggle(): void {
  open.value = !open.value
}

async function openReply(): Promise<void> {
  open.value = true
  await nextTick()
  promptRef.value?.textareaRef?.focus()
}

/** Reading the brief's request unpins it. */
async function markRead(): Promise<void> {
  try {
    await familiar.markCardRead(props.card.id)
  } catch (error) {
    notifyError({
      title: "Couldn't mark the brief read",
      error,
      description: 'It stays pinned. Try again, or restart Familiar from Settings.'
    })
  }
}

function readBrief(): void {
  if (!digestDay.value) return
  familiar.showBrief(digestDay.value)
  void markRead()
}

async function send(): Promise<void> {
  if (!canSend.value) return
  sending.value = true
  try {
    if (await actions.replyToRequest(props.card, reply.value.trim())) reply.value = ''
  } finally {
    sending.value = false
  }
}
</script>
