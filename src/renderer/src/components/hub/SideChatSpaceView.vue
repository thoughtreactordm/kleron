<template>
  <!-- Space Quick-Act view inside HubSideChat: inspect a live space's active conversation, resolve
       pending prompts, or steer it with a 1-line message without leaving the Hub. -->
  <div class="flex h-full min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-2">
      <SpaceMark
        v-if="space"
        :space="space"
        size="sm"
        class="text-xs text-toned"
      />
      <UIcon
        v-else
        name="i-tabler-folder"
        class="size-4 shrink-0 text-muted"
      />
      <div class="min-w-0 flex-1">
        <h2 class="type-item-title truncate text-highlighted">
          {{ spaceName }}
        </h2>
        <p class="truncate text-xs text-muted">
          {{ statusLine }}
        </p>
      </div>
      <UButton
        label="Go to space"
        size="xs"
        color="neutral"
        variant="ghost"
        trailing-icon="i-tabler-arrow-up-right"
        class="shrink-0"
        data-sidechat-go-to-space
        @click="goToSpace"
      />
      <UButton
        icon="i-tabler-x"
        aria-label="Close side chat"
        size="xs"
        color="neutral"
        variant="ghost"
        class="shrink-0"
        data-sidechat-close
        @click="sideChat.close()"
      />
    </header>

    <div
      v-if="
        missionMilestone &&
        (missionMilestone.milestone.worktreePath || missionMilestone.milestone.settlementStatus)
      "
      data-sidechat-mission-settlement
      class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-default bg-elevated/30 px-3 py-1.5"
    >
      <span class="truncate text-xs text-muted">
        {{ missionMilestone.mission.title }}
      </span>
      <MissionSettlementBadge
        :status="missionMilestone.milestone.settlementStatus"
        :has-worktree="Boolean(missionMilestone.milestone.worktreePath)"
        :show-actions="Boolean(missionMilestone.milestone.worktreePath)"
        :busy-mode="missionsStore.settlingByMilestone[missionMilestone.milestone.id] ?? null"
        @settle="onSettleMilestone"
      />
    </div>

    <div
      ref="scrollerRef"
      class="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-3 py-3"
    >
      <div
        v-if="isHydrating"
        class="flex flex-col gap-3 py-2"
        aria-busy="true"
        aria-label="Loading conversation"
      >
        <USkeleton class="ms-auto h-8 w-3/5 rounded-xl" />
        <USkeleton class="h-16 w-4/5 rounded-xl" />
        <USkeleton class="h-10 w-2/3 rounded-xl" />
      </div>

      <template v-else-if="hasActivity">
        <div
          v-if="messages.length"
          class="flex min-w-0 flex-col gap-3"
        >
          <ChatMessageList :messages="messages" />
        </div>
        <div
          v-if="permissions.length"
          class="mt-3"
        >
          <ChatPermissionPrompt
            :requests="permissions"
            :conversation-id="activeConvId"
            :background="true"
            @resume="onPermissionResume"
            @lost="onPermissionLost"
          />
        </div>
      </template>

      <div
        v-else
        class="my-auto flex flex-col items-center gap-2 px-3 py-8 text-center"
        data-sidechat-space-idle
      >
        <p class="text-sm leading-6 text-muted">
          {{ spaceName }} is live with no active agent runs. Message it below or jump into the
          space.
        </p>
      </div>
    </div>

    <div class="shrink-0 border-t border-default px-3 py-2.5">
      <UChatPrompt
        v-model="draft"
        variant="subtle"
        :rows="1"
        :maxrows="4"
        autoresize
        :placeholder="`Message ${spaceName}…`"
        :aria-label="`Message ${spaceName}`"
        :disabled="sending"
        class="w-full"
        data-sidechat-steer-input
        @submit="sendSteer"
      >
        <template #footer>
          <AgentSelectorBar
            :streaming="isStreaming"
            :conversation-id="composerKey"
            :hide-clear="true"
            @agent-change="onAgentChange"
          >
            <template #actions>
              <UChatPromptSubmit
                type="button"
                color="primary"
                variant="solid"
                size="xs"
                aria-label="Send message"
                :loading="sending"
                :disabled="!draft.trim() || sending"
                data-sidechat-steer-send
                @click="sendSteer"
              />
            </template>
          </AgentSelectorBar>
        </template>
      </UChatPrompt>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import SpaceMark from './SpaceMark.vue'
import MissionSettlementBadge from './MissionSettlementBadge.vue'
import AgentSelectorBar from '@renderer/components/chat/AgentSelectorBar.vue'
import ChatMessageList from '@renderer/components/chat/ChatMessageList.vue'
import ChatPermissionPrompt from '@renderer/components/chat/ChatPermissionPrompt.vue'
import type { MissionSettlementMode } from '@shared/missions'
import { normalizeReasoningEffort } from '@shared/modelCapabilities'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatSend } from '@renderer/composables/useChatSend'
import { useHubSideChat } from '@renderer/composables/useHubSideChat'
import { useNeedsYou } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useAppStore } from '@renderer/stores/app'
import { useChatStore, type QueuedChatMessage } from '@renderer/stores/chat'
import { useMissionsStore } from '@renderer/stores/missions'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  spaceId: string
  conversationId?: string | null
}>()

provideChatEmbed({ embedded: true, popover: true, hideFamiliarAvatars: true })

const sideChat = useHubSideChat()
const strip = useSpacesStrip()
const needsYou = useNeedsYou()
const chatStore = useChatStore()
const appStore = useAppStore()
const missionsStore = useMissionsStore()
missionsStore.ensureLoaded()
const { sendOrQueue } = useChatSend()
const { agents } = useAgentConfig()

const space = computed(() => strip.spaces.value.find((s) => s.id === props.spaceId) ?? null)
const spaceName = computed(
  () =>
    space.value?.name ??
    strip.registry.entries.value.find((e) => e.id === props.spaceId)?.name ??
    'Space'
)

const activeConvId = computed<string | null>(() => {
  if (props.conversationId) return props.conversationId
  const runningConv = space.value?.agents.find((a) => a.conversationId)?.conversationId
  if (runningConv) return runningConv
  const waitingItem = needsYou.value.find(
    (item) => item.spaceId === props.spaceId && item.target.kind === 'conversation'
  )
  if (waitingItem?.target.kind === 'conversation') return waitingItem.target.conversationId
  return chatStore.spaceConversationIdFor(props.spaceId)
})

// Stable draft composer key when the Space has no conversation yet, so model/effort/mode picks
// carry cleanly into the newly created conversation on first send.
const composerKey = computed(() => activeConvId.value ?? `space-sidechat:${props.spaceId}`)

function onAgentChange(id: string): void {
  const currentId = chatStore.agentConfigFor(composerKey.value)?.id ?? null
  if (activeConvId.value && id !== currentId) {
    chatStore.endSession(activeConvId.value, 'model-switch')
  }
  const agent = agents.value.find((a) => a.id === id)
  if (!agent) return
  chatStore.setComposerAgent(composerKey.value, agent)
  const effort = chatStore.effortFor(composerKey.value)
  if (agent.capability && effort && !normalizeReasoningEffort(agent.capability, effort)) {
    chatStore.setComposerEffort(composerKey.value, null)
  }
}

const missionMilestone = computed(() => missionsStore.missionForChildChat(activeConvId.value))

async function onSettleMilestone(mode: MissionSettlementMode): Promise<void> {
  const link = missionMilestone.value
  if (!link) return
  try {
    const res = await missionsStore.settleMilestone({
      missionId: link.mission.id,
      milestoneId: link.milestone.id,
      mode
    })
    if (res && !res.ok && res.error) {
      notifyError({
        title: `Couldn't settle "${link.milestone.title}"`,
        description: res.error
      })
    }
  } catch (err) {
    notifyError({ title: `Couldn't settle "${link.milestone.title}"`, error: err })
  }
}

provideChatConversation(activeConvId)

watch(
  activeConvId,
  (id) => {
    if (id && !chatStore.isLoadedFor(id)) {
      void chatStore.hydrateConversation(id)
    }
  },
  { immediate: true }
)

const messages = computed(() =>
  activeConvId.value ? chatStore.getMessagesFor(activeConvId.value) : []
)
const permissions = computed(() =>
  activeConvId.value ? chatStore.getPermissionsFor(activeConvId.value) : []
)
const isHydrating = computed(() =>
  activeConvId.value ? chatStore.isHydratingFor(activeConvId.value) : false
)
const isStreaming = computed(() =>
  activeConvId.value ? chatStore.isStreamingFor(activeConvId.value) : false
)
const hasActivity = computed(
  () => messages.value.length > 0 || permissions.value.length > 0 || isStreaming.value
)

const statusLine = computed(() => {
  const parts: string[] = []
  if (space.value?.branch) parts.push(space.value.branch)
  const waiting = space.value?.attention.length ?? 0
  const running = space.value?.agents.length ?? 0
  if (waiting > 0) parts.push(`${waiting} waiting`)
  else if (running > 0) parts.push(`${running} running`)
  else if (space.value?.live) parts.push('Live')
  else parts.push('Idle')
  return parts.join(' · ')
})

const scrollerRef = ref<HTMLElement | null>(null)
watch(
  [activeConvId, () => messages.value.length, () => chatStore.scrollGeneration],
  async () => {
    await nextTick()
    if (scrollerRef.value) {
      scrollerRef.value.scrollTop = scrollerRef.value.scrollHeight
    }
  },
  { immediate: true }
)

const draft = ref('')
const sending = ref(false)

function buildQueuedMessage(text: string): QueuedChatMessage {
  return {
    id: crypto.randomUUID(),
    agentPrompt: text,
    text,
    displayContent: text,
    queuedAt: new Date().toISOString()
  }
}

async function sendSteer(): Promise<void> {
  const text = draft.value.trim()
  if (!text || sending.value) return
  sending.value = true
  draft.value = ''
  try {
    let convId = activeConvId.value
    if (!convId) {
      const draftKey = composerKey.value
      const draftAgent = chatStore.agentConfigFor(draftKey)
      const draftEffort = chatStore.effortFor(draftKey)
      const draftMode = chatStore.permissionModeFor(draftKey)
      const cwd = appStore.projectFor(props.spaceId)?.path ?? space.value?.path
      convId = await chatStore.createConversation(text.split('\n')[0], {
        spaceId: props.spaceId,
        ...(cwd ? { cwd } : {})
      })
      if (draftAgent) chatStore.setComposerAgent(convId, draftAgent)
      if (draftEffort) chatStore.setComposerEffort(convId, draftEffort)
      chatStore.setPermissionModeFor(convId, draftMode)
      sideChat.openSpace(props.spaceId, convId)
    }
    await sendOrQueue(convId, buildQueuedMessage(text))
  } catch (err) {
    draft.value = text
    notifyError({ title: `Couldn't message ${spaceName.value}`, error: err })
  } finally {
    sending.value = false
  }
}

async function onPermissionResume(text: string): Promise<void> {
  const convId = activeConvId.value
  if (!convId) return
  try {
    await sendOrQueue(convId, buildQueuedMessage(text))
  } catch (err) {
    notifyError({ title: `Couldn't resume ${spaceName.value}`, error: err })
  }
}

function onPermissionLost(text: string): void {
  draft.value = text
}

function goToSpace(): void {
  sideChat.close()
  // enterSpace reports its own failures.
  void strip.enterSpace(props.spaceId)
}
</script>
