<template>
  <UChatMessage
    :id="msg.id"
    role="assistant"
    :parts="[]"
    side="left"
    variant="ghost"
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
            :class="contentSpacingClass"
          >
            <UBadge
              v-if="msg.agentLabel"
              :label="msg.agentLabel"
              :icon="msg.agentIcon"
              size="md"
              variant="subtle"
              color="secondary"
              class="w-fit"
            />

            <!-- Structured parts grouped into segments (text | choice | round) -->
            <MessageParts
              v-if="showParts"
              :segments="segments"
              :rendered-text-html="renderedTextHtml"
              :is-round-collapsed="isRoundCollapsed"
              :streaming="msg.streaming === true"
              :round-summary="roundSummary"
              :on-markdown-click="onMarkdownClick"
              @select-choice="(part, key) => emit('selectChoice', part, key)"
              @select-binary-choice="(part, key) => emit('selectBinaryChoice', part, key)"
              @approve-plan="(part) => emit('approvePlan', part)"
              @reject-plan="(part) => emit('rejectPlan', part)"
              @open-plan-markdown="(part) => emit('openPlanMarkdown', part)"
            />

            <!-- Fallback: plain content -->
            <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events vuejs-accessibility/no-static-element-interactions -->
            <div
              v-else-if="fallbackContentHtml"
              class="chat-markdown text-base leading-relaxed"
              @click="onMarkdownClick"
              v-html="fallbackContentHtml"
            />

            <!-- The user cut this reply short. -->
            <UBadge
              v-if="stopped"
              :label="STOP_MARKER_LABEL.stopped"
              icon="i-lucide-square"
              color="neutral"
              variant="subtle"
              size="sm"
              class="w-fit"
            />

            <!-- Streaming indicator — playful animated phrase -->
            <Transition name="chat-fade">
              <GeneratingIndicator
                v-if="msg.streaming"
                :rotation="rotationTick"
                :progress="progressState"
                class="pt-1"
              />
            </Transition>

            <!-- Action bar: copy + retry — revealed on hover, hidden while streaming -->
            <div
              v-if="!msg.streaming"
              class="pointer-events-none flex items-center gap-0.5 opacity-0 transition-opacity group-hover/msg:pointer-events-auto group-hover/msg:opacity-100"
            >
              <UTooltip :text="isMsgCopied ? 'Copied!' : 'Copy'">
                <UButton
                  :icon="isMsgCopied ? 'i-lucide-check' : 'i-lucide-copy'"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  @click="copyMessage"
                />
              </UTooltip>
              <UTooltip
                v-if="speechEnabled"
                :text="isThisSpeaking ? 'Stop' : 'Speak'"
              >
                <UButton
                  :icon="isThisSpeaking ? 'i-lucide-square' : 'i-lucide-volume-2'"
                  :loading="isThisBusy"
                  size="xs"
                  variant="ghost"
                  :color="isThisSpeaking ? 'primary' : 'neutral'"
                  @click="toggleSpeak"
                />
              </UTooltip>
              <UTooltip
                v-if="isLastAssistantMessage"
                text="Retry"
              >
                <UButton
                  icon="i-lucide-rotate-ccw"
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  :disabled="convIsStreaming"
                  @click="emit('retry')"
                />
              </UTooltip>
            </div>
          </div>
        </div>
      </UContextMenu>
    </template>
  </UChatMessage>
</template>

<script setup lang="ts">
import { computed, ref, toRef } from 'vue'
import type { ContextMenuItem } from '@nuxt/ui'
import type { ContextCard } from '@shared/contextCards'
import { STOP_MARKER_LABEL } from '@shared/chatStopMarker'
import { useHandToFamiliar } from '@renderer/composables/useHandToFamiliar'
import { useChatStore } from '@renderer/stores/chat'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatDensityMode } from '@shared/settings/schema'
import { useSpeech, speakableText } from '@renderer/composables/useSpeech'
import { useMountEntrance } from '@renderer/composables/useMountEntrance'
import { copyToClipboard } from '@renderer/utils/clipboard'
import {
  useMessageSegments,
  type ChoicePart,
  type BinaryChoicePart,
  type PlanPart
} from '@renderer/composables/useMessageSegments'
import MessageParts from './MessageParts.vue'
import GeneratingIndicator from './GeneratingIndicator.vue'
import type { ChatMessage } from '../../types'

const props = defineProps<{
  msg: ChatMessage
  /** The user stopped this reply part-way. */
  stopped?: boolean
  /** Delegated click handler for `.chat-markdown` wrappers (file refs etc.). */
  onMarkdownClick: (event: MouseEvent) => void
}>()

const emit = defineEmits<{
  (e: 'selectChoice', part: ChoicePart, key: string): void
  (e: 'selectBinaryChoice', part: BinaryChoicePart, key: 'yes' | 'no'): void
  (e: 'approvePlan', part: PlanPart): void
  (e: 'rejectPlan', part: PlanPart): void
  (e: 'openPlanMarkdown', part: PlanPart): void
  (e: 'retry'): void
}>()

const chatStore = useChatStore()
const settingsStore = useSettingsStore()
const entranceClass = useMountEntrance()

// Retry belongs to the thread this message is rendered in — the panel that owns
// it, not whichever conversation currently has focus.
const { conversationId } = useChatConversation()
const convIsStreaming = computed(() => chatStore.isStreamingFor(conversationId.value))

/** Flex gap (not space-y) so MessageParts can add a larger reply top margin. */
const contentSpacingClass = computed(() => {
  const density = settingsStore.get('chat.densityMode') as ChatDensityMode
  if (density === 'spacious') return 'flex flex-col gap-3'
  if (density === 'compact' || density === 'quiet') return 'flex flex-col gap-1.5'
  return 'flex flex-col gap-2'
})

const {
  segments,
  renderedTextHtml,
  showParts,
  fallbackContentHtml,
  isRoundCollapsed,
  rotationTick,
  progressState,
  roundSummary
} = useMessageSegments(toRef(props, 'msg'))

// ── Message copy ──────────────────────────────────────────────────────────────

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

// ── Right-click menu ──────────────────────────────────────────────────────────
// It takes the right-click from the global edit menu, so it copies too: the
// selection when there is one inside this message, else the whole message.

const hand = useHandToFamiliar()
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

function messageCard(text: string, excerpt: boolean): ContextCard {
  const who = props.msg.agentLabel || 'Agent'
  return {
    id: crypto.randomUUID(),
    type: 'pasted-text',
    title: excerpt ? `Excerpt of ${who}'s message` : `${who}'s message`,
    summary: text.length > 80 ? `${text.slice(0, 80)}…` : text,
    content: text,
    source: {
      panelId: 'chat',
      metadata: { conversationId: conversationId.value, messageId: props.msg.id }
    },
    pinned: true,
    createdAt: Date.now()
  }
}

/** Built when it opens, so it sees the selection the right-click left. */
function onMenuOpen(open: boolean): void {
  if (!open) return
  const excerpt = selectedText()
  const text = excerpt || props.msg.content
  menuItems.value = [
    [
      excerpt
        ? {
            label: 'Copy',
            icon: 'i-lucide-copy',
            onSelect: () => void copyToClipboard(excerpt)
          }
        : { label: 'Copy message', icon: 'i-lucide-copy', onSelect: () => void copyMessage() },
      ...(text ? hand.menuItem(() => messageCard(text, !!excerpt)) : [])
    ]
  ]
}

const isLastAssistantMessage = computed(() => {
  if (props.msg.role !== 'agent') return false
  return chatStore.retryTargetIdFor(conversationId.value) === props.msg.id
})

// ── Speak / Stop ──────────────────────────────────────────────────────────────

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
