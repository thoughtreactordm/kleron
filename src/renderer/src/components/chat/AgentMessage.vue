<template>
  <UChatMessage
    :id="msg.id"
    role="assistant"
    :parts="[]"
    side="left"
    variant="ghost"
    :compact="popover"
    :ui="{
      root: 'min-w-0 max-w-full',
      container: 'min-w-0 max-w-full',
      body: 'flex-1 min-w-0 max-w-full',
      content: 'min-w-0 max-w-full'
    }"
    :class="['chat-msg-root', entranceClass]"
  >
    <template #content>
      <!-- Right-click: copy, or hand the message (or the selected part) to Familiar -->
      <UContextMenu
        :items="menuItems"
        @update:open="onMenuOpen"
      >
        <!-- The trigger is a plain wrapper: Reka clones it, so the ref sits one level in -->
        <div>
          <div
            ref="bodyRef"
            class="group/msg"
            :class="showFamiliarGutter ? 'flex items-start gap-3' : contentSpacingClass"
            @pointerenter="armed = true"
            @focusin="armed = true"
          >
            <!-- Familiar thread gutter: 44px portrait on group lead, hover timestamp on follow-ups -->
            <div
              v-if="showFamiliarGutter"
              class="flex w-11 shrink-0 justify-center"
            >
              <FamiliarAvatar
                v-if="!grouped"
                :look="squadLook(familiar!)"
                :expression="msg.streaming ? 'working' : 'done'"
                :size="44"
                :badge="false"
                class="mt-0.5"
              />
              <span
                v-else
                class="pt-1 type-micro tabular-nums text-dimmed opacity-0 transition-opacity group-hover/msg:opacity-100"
                :title="fullDateTime(msg.timestamp)"
              >
                {{ shortClock }}
              </span>
            </div>

            <div
              class="min-w-0 flex-1"
              :class="contentSpacingClass"
            >
              <div
                v-if="familiar && !grouped"
                class="flex flex-wrap items-center gap-1.5"
              >
                <FamiliarAvatar
                  v-if="showCompactFamiliarAvatar"
                  :look="squadLook(familiar)"
                  :expression="msg.streaming ? 'working' : 'done'"
                  :size="20"
                  :badge="false"
                  class="shrink-0"
                />
                <span class="type-item-title text-highlighted">{{ familiar.name }}</span>
                <span
                  class="text-xs tabular-nums text-dimmed"
                  :title="fullDateTime(msg.timestamp)"
                >
                  {{ clockTime(msg.timestamp)
                  }}<template v-if="msg.agentLabel"> · {{ msg.agentLabel }}</template>
                </span>
              </div>

              <div
                v-else-if="!familiar && (msg.agentLabel || msg.agentIcon)"
                class="flex items-center gap-2.5"
              >
                <UAvatar
                  :icon="standardAgentIcon"
                  :alt="msg.agentLabel || 'Agent'"
                  size="lg"
                  color="secondary"
                  :ui="{
                    root: msg.streaming
                      ? 'ring-1 ring-inset ring-secondary/40'
                      : 'ring-1 ring-inset ring-secondary/20',
                    icon: 'size-5'
                  }"
                />
                <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span
                    v-if="msg.agentLabel"
                    class="type-item-title text-highlighted"
                    >{{ msg.agentLabel }}</span
                  >
                  <span
                    v-if="msg.timestamp"
                    class="text-xs tabular-nums text-dimmed"
                    :title="fullDateTime(msg.timestamp)"
                  >
                    {{ clockTime(msg.timestamp) }}
                  </span>
                </div>
              </div>

              <!-- Structured parts grouped into segments (text | choice | round) -->
              <MessageParts
                v-if="showParts"
                :segments="segments"
                :spacing-class="contentSpacingClass"
                :rendered-text-chunks="renderedTextChunks"
                :is-round-collapsed="isRoundCollapsed"
                :streaming="msg.streaming === true"
                :running-thought="runningThought"
                :round-summary="roundSummary"
                :on-markdown-click="onMarkdownClick"
                @select-choice="(part, key) => emit('selectChoice', part, key)"
                @select-binary-choice="(part, key) => emit('selectBinaryChoice', part, key)"
                @approve-plan="(part) => emit('approvePlan', part)"
                @reject-plan="(part) => emit('rejectPlan', part)"
                @open-plan-markdown="(part) => emit('openPlanMarkdown', part)"
              />

              <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- delegated clicks on links in rendered markdown; a focused link's Enter fires the same click -->
              <div
                v-else-if="fallbackContentHtml"
                class="chat-markdown text-base leading-relaxed"
                @click="onMarkdownClick"
                v-html="fallbackContentHtml"
              />

              <!-- Deep-link pill back to the child job chat for steered replies and relays. -->
              <div
                v-if="squadJobLink && !msg.streaming"
                class="flex items-center"
              >
                <UButton
                  :label="squadJobLink.title"
                  icon="i-tabler-arrow-up-right"
                  color="neutral"
                  variant="soft"
                  size="xs"
                  data-testid="squad-job-link-pill"
                  @click="openSquadJobChat"
                />
              </div>

              <!-- Quiet inline chip and apply ask when the Familiar proposed a playbook or you.md
                   edit. -->
              <div
                v-if="familiar && editProposed && !msg.streaming"
                class="flex flex-col gap-1.5"
              >
                <div
                  data-testid="edit-proposed-chip"
                  class="flex items-center gap-1.5 text-xs text-muted"
                >
                  <UIcon
                    name="i-tabler-file-pencil"
                    class="size-3.5 text-primary"
                  />
                  <span>{{
                    editProposed === 'you' ? 'Proposed About you edit' : 'Proposed playbook edit'
                  }}</span>
                </div>
                <SquadAskQuickActions
                  v-if="proposedOpenAsks.length"
                  :asks="proposedOpenAsks"
                />
              </div>

              <UBadge
                v-if="stopped"
                :label="STOP_MARKER_LABEL.stopped"
                icon="i-tabler-square"
                color="error"
                variant="subtle"
                size="md"
                class="w-fit"
              />

              <Transition name="chat-fade">
                <GeneratingIndicator
                  v-if="showBusyIndicator && liveBusyStatus"
                  :status="liveBusyStatus"
                />
              </Transition>

              <SquadFeedbackBar
                v-if="familiar && !msg.streaming"
                :msg="msg"
                :familiar="familiar"
              />

              <div
                v-if="!msg.streaming"
                class="flex items-center gap-0.5"
                :class="
                  answers
                    ? ''
                    : 'pointer-events-none opacity-0 transition-opacity group-hover/msg:pointer-events-auto group-hover/msg:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100'
                "
              >
                <IconButton
                  :label="isMsgCopied ? 'Copied!' : 'Copy'"
                  :tooltip="armed"
                  :icon="isMsgCopied ? 'i-tabler-check' : 'i-tabler-copy'"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  @click="copyMessage"
                />
                <IconButton
                  v-if="speechEnabled"
                  :label="isThisSpeaking ? 'Stop' : 'Speak'"
                  :tooltip="armed"
                  :icon="isThisSpeaking ? 'i-tabler-square' : 'i-tabler-volume'"
                  :loading="isThisBusy"
                  size="xs"
                  variant="ghost"
                  :color="isThisSpeaking ? 'primary' : 'neutral'"
                  @click="toggleSpeak"
                />
                <IconButton
                  v-if="spinOffAllowed"
                  label="Spin off side chat"
                  :tooltip="armed"
                  icon="i-tabler-layout-board-split"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  @click="spinOffMessage()"
                />
                <IconButton
                  v-if="isLastAssistantMessage"
                  ref="retryButton"
                  label="Retry"
                  :tooltip="armed"
                  icon="i-tabler-rotate"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="convIsStreaming"
                  @click="emit('retry')"
                />
                <AnswerArrows
                  v-if="answers"
                  :answers="answers"
                  :settled="answersSettled"
                />
              </div>
              <p
                v-if="answers && !answersSettled && !msg.streaming && answers.shown < answers.total"
                class="text-xs text-muted"
              >
                Your next message goes on from this answer.
              </p>

              <ConfirmInPlace
                v-if="retryQuestion"
                class="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2"
                aria-label="Confirm retrying"
                :text="retryWarning(retryQuestion)"
                label="Retry"
                icon="i-tabler-rotate"
                @cancel="onCancelRetry"
                @confirm="emit('retry', true)"
              />
            </div>
          </div>
        </div>
      </UContextMenu>
    </template>
  </UChatMessage>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, toRef, useTemplateRef } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import { STOP_MARKER_LABEL } from '@shared/chatStopMarker'
import { agentBrandIcon } from '@shared/agentBrands'
import { deriveLiveBusyStatus, type LiveBusyStatus } from '@shared/chat/liveActivity'
import { useChatStore } from '@renderer/stores/chat'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChecksStore } from '@renderer/stores/checks'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { provideChatMessage, useChatConversation } from '@renderer/composables/useChatConversation'
import { cancelRetry, retryQuestionFor, retryWarning } from '@renderer/composables/useChatRetry'
import { useChatSpinOff } from '@renderer/composables/useChatSpinOff'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatDensity } from '@shared/settings/schema'
import { useSpeech, speakableText } from '@renderer/composables/useSpeech'
import { useMountEntrance } from '@renderer/composables/useMountEntrance'
import { copyToClipboard } from '@renderer/utils/clipboard'
import {
  useMessageSegments,
  type ChoicePart,
  type BinaryChoicePart,
  type PlanPart
} from '@renderer/composables/useMessageSegments'
import AnswerArrows from './AnswerArrows.vue'
import MessageParts from './MessageParts.vue'
import ConfirmInPlace from '@renderer/components/shared/ConfirmInPlace.vue'
import IconButton from '@renderer/components/shared/IconButton.vue'
import GeneratingIndicator from './GeneratingIndicator.vue'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import SquadAskQuickActions from './squad/SquadAskQuickActions.vue'
import SquadFeedbackBar from './squad/SquadFeedbackBar.vue'
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { clockTime, fullDateTime } from '@renderer/utils/chatTimeMarks'
import type { AnswerVersions } from '@shared/chatDb'
import type { SquadDocEditTarget } from '@shared/familiar/squad'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'
import type { ChatMessage, ChatMessagePart } from '../../types'

const props = defineProps<{
  msg: ChatMessage
  stopped?: boolean
  familiar?: SquadRosterEntry | null
  /** True when this Familiar reply continues the previous Familiar item on the same model. */
  grouped?: boolean
  /** Target proposed via `kleron_squad_propose_edit` on this Familiar reply. */
  editProposed?: SquadDocEditTarget
  answers?: AnswerVersions
  answersSettled?: boolean
  /** Delegated click handler for `.chat-markdown` wrappers (file refs etc.). */
  onMarkdownClick: (event: MouseEvent) => void
}>()

const { hideFamiliarAvatars = false, popover = false } = useChatEmbed()
const showFamiliarGutter = computed(() =>
  Boolean(props.familiar && !hideFamiliarAvatars && !popover)
)
const showCompactFamiliarAvatar = computed(() =>
  Boolean(props.familiar && !hideFamiliarAvatars && popover)
)
const squadJobLink = computed(() => {
  const part = props.msg.parts?.find(
    (p): p is Extract<ChatMessagePart, { type: 'squad-job-link' }> => p.type === 'squad-job-link'
  )
  return part ?? null
})
function openSquadJobChat(): void {
  if (!squadJobLink.value) return
  void useSquadThreads().openJobChat(squadJobLink.value.spaceId, squadJobLink.value.chatId)
}
const shortClock = computed(() => clockTime(props.msg.timestamp).replace(/\s?[AP]M$/i, ''))
const standardAgentIcon = computed(
  () =>
    props.msg.agentIcon ||
    (props.msg.brand ? agentBrandIcon(props.msg.brand) : undefined) ||
    'i-tabler-robot'
)

const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry', confirmed?: boolean): void
}>()

const chatStore = useChatStore()
const backgroundTasksStore = useBackgroundTasksStore()
const checksStore = useChecksStore()
const taskBindingsStore = useTaskBindingsStore()
const settingsStore = useSettingsStore()
const squadStatus = useSquadStatusStore()
const entranceClass = useMountEntrance()

const proposedAskIds = computed(() => {
  const ids = new Set<string>()
  for (const part of props.msg.parts ?? []) {
    if (part.type !== 'tool-result' || part.isError || typeof part.content !== 'string') continue
    try {
      const parsed = JSON.parse(part.content) as { askId?: unknown }
      if (typeof parsed?.askId === 'string' && parsed.askId) ids.add(parsed.askId)
    } catch {
      // non-JSON tool result
    }
  }
  return ids
})

const proposedOpenAsks = computed(() => {
  if (!props.familiar || !props.editProposed || props.msg.streaming) return []
  const famId = props.familiar.id
  const docEdits = squadStatus.asks.filter(
    (a) => a.ask.kind === 'doc-edit' && a.familiar?.id === famId
  )
  if (proposedAskIds.value.size > 0) {
    return docEdits.filter((a) => proposedAskIds.value.has(a.id))
  }
  if (!isLastAssistantMessage.value) return []
  return docEdits.filter((a) => a.ask.kind === 'doc-edit' && a.ask.target === props.editProposed)
})

// Retry belongs to the thread this message is rendered in — the panel that owns
// it, not whichever conversation currently has focus.
const { conversationId } = useChatConversation()
provideChatMessage(computed(() => props.msg.id))
const { canSpinOff, spinOff } = useChatSpinOff()
const spinOffAllowed = canSpinOff(conversationId)

/** Spin off a side chat seeded with this reply, or the part of it that's selected. */
function spinOffMessage(selection = ''): void {
  if (!conversationId.value) return
  void spinOff({
    conversationId: conversationId.value,
    messageId: props.msg.id,
    kind: 'assistant-block',
    text: selection || props.msg.content
  })
}
const convIsStreaming = computed(() => chatStore.isStreamingFor(conversationId.value))

/** Flex gap (not space-y) scaled 1× / 1.5× / 2× with `chat.density`. */
const contentSpacingClass = computed(() => {
  const density = (settingsStore.get('chat.density') as ChatDensity) ?? 'cozy'
  if (density === 'spacious') return 'flex flex-col gap-4'
  if (density === 'cozy') return 'flex flex-col gap-3'
  return 'flex flex-col gap-2'
})

const {
  segments,
  renderedTextChunks,
  showParts,
  fallbackContentHtml,
  isRoundCollapsed,
  runningThought,
  roundSummary
} = useMessageSegments(toRef(props, 'msg'))

const mountedAt = Date.now()
const turnStartedAt = computed(() => {
  const parsed = Date.parse(props.msg.timestamp)
  return Number.isFinite(parsed) ? parsed : mountedAt
})

// Gate reactive store reads behind `props.msg.streaming` so completed messages
// in a long thread never subscribe to backgroundTasks / pendingPermissions.
const liveBusyStatus = computed<LiveBusyStatus | null>(() => {
  if (!props.msg.streaming) return null
  const convId = conversationId.value
  return deriveLiveBusyStatus({
    parts: props.msg.parts,
    content: props.msg.content,
    runningTasks: backgroundTasksStore.tasksFor(convId),
    hasPendingPermission: chatStore.getPermissionsFor(convId).length > 0,
    startedAt: turnStartedAt.value
  })
})

/**
 * Suppress `waiting-permission` whenever ChatWaitingBar (running/parked tasks)
 * or ChatPermissionPrompt (pending permission requests) is already rendering
 * above the composer, so the two never double-render.
 */
const showBusyIndicator = computed(() => {
  const status = liveBusyStatus.value
  if (!status) return false
  if (status.phase === 'waiting-permission') {
    const convId = conversationId.value
    const boundCardIds = taskBindingsStore.taskIdsForConversation(convId)
    const waitingBarVisible =
      chatStore.getWaitingTasksFor(convId).length > 0 ||
      backgroundTasksStore.tasksFor(convId).length > 0 ||
      checksStore.inFlightRunsForConversation(convId, boundCardIds).length > 0
    const permissionPromptVisible = chatStore.getPermissionsFor(convId).length > 0
    if (waitingBarVisible || permissionPromptVisible) return false
  }
  return true
})

/**
 * The action bar's tooltips mount on the first hover or focus, not with every
 * message in a long thread (see LazyTooltip).
 */
const armed = ref(false)

const isMsgCopied = ref(false)
let msgCopyTimeout: ReturnType<typeof setTimeout> | null = null

async function copyMessage(): Promise<void> {
  const success = await copyToClipboard(props.msg.content)
  if (!success) return
  isMsgCopied.value = true
  if (msgCopyTimeout) clearTimeout(msgCopyTimeout)
  msgCopyTimeout = setTimeout(() => {
    isMsgCopied.value = false
  }, 2000)
}
onBeforeUnmount(() => {
  if (msgCopyTimeout) clearTimeout(msgCopyTimeout)
})

// Takes the right-click from the global edit menu, so it copies too: the selection when there is
// one inside this message, else the whole message.

const bodyRef = ref<HTMLElement | null>(null)
const menuItems = ref<ContextMenuItem[][]>([])

/** The text selected inside this message, if any. */
function selectedText(): string {
  const selection = window.getSelection()
  const body = bodyRef.value
  if (!selection || selection.isCollapsed || !body) return ''
  if (!body.contains(selection.anchorNode) || !body.contains(selection.focusNode)) return ''
  return selection.toString().trim()
}

/** Built when it opens, so it sees the selection the right-click left. */
function onMenuOpen(open: boolean): void {
  if (!open) return
  const excerpt = selectedText()
  menuItems.value = [
    [
      excerpt
        ? {
            label: 'Copy',
            icon: 'i-tabler-copy',
            onSelect: () => void copyToClipboard(excerpt)
          }
        : {
            label: 'Copy message',
            icon: 'i-tabler-copy',
            onSelect: () => void copyMessage()
          },
      ...(spinOffAllowed.value && !props.msg.streaming
        ? [
            {
              label: excerpt ? 'Spin off side chat from selection' : 'Spin off side chat',
              icon: 'i-tabler-layout-board-split',
              onSelect: () => spinOffMessage(excerpt)
            }
          ]
        : [])
    ]
  ]
}

const isLastAssistantMessage = computed(() => {
  if (props.msg.role !== 'agent') return false
  return chatStore.retryTargetIdFor(conversationId.value) === props.msg.id
})

const retryButton = useTemplateRef<{ el: HTMLElement | null }>('retryButton')
const retryQuestion = computed(() =>
  isLastAssistantMessage.value ? retryQuestionFor(conversationId.value) : null
)
function onCancelRetry(): void {
  cancelRetry(conversationId.value)
  void nextTick(() => retryButton.value?.el?.focus())
}

const { state: speechState, speak, stop } = useSpeech()

const speechEnabled = computed(
  () =>
    (settingsStore.get('chat.speech.enabled') as boolean) &&
    (settingsStore.get('chat.speech.tts.enabled') as boolean)
)
const isThisSpeaking = computed(() => speechState.speakingId === props.msg.id)
const isThisBusy = computed(() => speechState.busy && speechState.speakingId === props.msg.id)

function toggleSpeak(): void {
  if (isThisSpeaking.value) {
    stop()
    return
  }
  void speak(speakableText(props.msg.content), props.msg.id)
}
</script>
