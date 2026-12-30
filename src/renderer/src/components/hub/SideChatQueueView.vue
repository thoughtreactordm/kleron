<template>
  <!-- Needs-You Queue view inside HubSideChat: steps through waiting space blockers and Familiar
       asks one at a time, advancing automatically when resolved. -->
  <div class="flex h-full min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-2">
      <UIcon
        name="i-tabler-alert-circle"
        class="size-4 shrink-0 text-warning"
      />
      <h2 class="type-item-title text-highlighted">Needs you</h2>
      <span
        v-if="ordered.length"
        class="text-xs tabular-nums text-muted"
        data-queue-counter
      >
        {{ current.index + 1 }} of {{ ordered.length }}
      </span>
      <div class="flex-1" />
      <UButton
        v-if="ordered.length > 1"
        label="Skip"
        size="xs"
        color="neutral"
        variant="ghost"
        data-queue-skip
        @click="skipCurrent"
      />
      <UButton
        icon="i-tabler-x"
        aria-label="Close side chat"
        size="xs"
        color="neutral"
        variant="ghost"
        data-sidechat-close
        @click="sideChat.close()"
      />
    </header>

    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
      <div
        v-if="!currentItem"
        class="my-auto flex flex-col items-center gap-2 px-3 py-8 text-center"
        data-queue-empty
      >
        <UIcon
          name="i-tabler-circle-check"
          class="size-7 text-success"
        />
        <p class="type-item-title text-highlighted">All caught up</p>
        <p class="text-xs text-muted">Nothing is waiting on you right now.</p>
      </div>

      <div
        v-else
        class="flex flex-col gap-3"
        data-queue-item
      >
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="type-item-title truncate text-highlighted">
              {{ spaceName(currentItem.spaceId) }}
            </p>
            <p class="truncate text-xs text-muted">
              {{
                [currentItem.context, timeAgo(currentItem.createdAt)].filter(Boolean).join(' · ')
              }}
            </p>
          </div>
          <UButton
            v-if="currentItem.spaceId"
            label="Go to space"
            size="xs"
            color="neutral"
            variant="ghost"
            trailing-icon="i-tabler-arrow-up-right"
            class="shrink-0"
            @click="openSpace(currentItem)"
          />
        </div>

        <HubSquadAsk
          v-if="currentItem.target.kind === 'squad'"
          :ask="currentItem.target.ask"
          :space-name="spaceName(currentItem.spaceId)"
        />

        <ChatPermissionPrompt
          v-else-if="livePermissionRequest"
          :requests="[livePermissionRequest]"
          :conversation-id="currentItem.target.conversationId"
          @resume="onResume(currentItem.target.conversationId, $event)"
          @lost="onLost(currentItem.target.conversationId, $event)"
        />

        <div
          v-else
          class="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3"
        >
          <p class="text-sm text-default">{{ currentItem.label }}</p>
          <div class="flex flex-wrap gap-1.5">
            <UButton
              v-if="currentItem.actions.includes('allow')"
              icon="i-tabler-check"
              label="Allow"
              size="xs"
              color="primary"
              variant="soft"
              :loading="deciding"
              @click="decideFallback(currentItem, true)"
            />
            <UButton
              v-if="currentItem.actions.includes('deny')"
              icon="i-tabler-x"
              label="Deny"
              size="xs"
              color="neutral"
              variant="soft"
              :disabled="deciding"
              @click="decideFallback(currentItem, false)"
            />
            <UButton
              v-if="currentItem.spaceId"
              label="Open in space"
              size="xs"
              color="neutral"
              variant="ghost"
              trailing-icon="i-tabler-arrow-up-right"
              @click="openSpace(currentItem)"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { PermissionRequest } from '@shared/streamEvents'
import ChatPermissionPrompt from '@renderer/components/chat/ChatPermissionPrompt.vue'
import HubSquadAsk from './HubSquadAsk.vue'
import { toolResumeText } from '@renderer/components/chat/permissionCard'
import { useChatSend } from '@renderer/composables/useChatSend'
import {
  orderQueueItems,
  resolveQueueCurrent,
  useHubSideChat
} from '@renderer/composables/useHubSideChat'
import { useNeedsYou, type NeedsYouItem } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useChatStore } from '@renderer/stores/chat'
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

const props = defineProps<{
  currentKey?: string | null
  skippedKeys: string[]
}>()

const sideChat = useHubSideChat()
const needsYou = useNeedsYou()
const strip = useSpacesStrip()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const { sendOrQueue } = useChatSend()

const ordered = computed(() => orderQueueItems(needsYou.value, props.skippedKeys))
const current = computed(() => resolveQueueCurrent(ordered.value, props.currentKey))
const currentItem = computed(() => current.value.item)

const livePermissionRequest = computed<PermissionRequest | null>(() => {
  const item = currentItem.value
  if (!item || item.target.kind !== 'conversation') return null
  return (
    chatStore.getPermissionsFor(item.target.conversationId).find((r) => r.requestId === item.id) ??
    null
  )
})

watch(
  () => ordered.value.length,
  (next, prev) => {
    if (prev !== undefined && prev > 0 && next === 0) {
      sideChat.close()
    }
  }
)

function spaceName(id: string): string {
  return strip.registry.entries.value.find((e) => e.id === id)?.name ?? 'Hub'
}

function skipCurrent(): void {
  const item = currentItem.value
  if (!item) return
  sideChat.skipQueueKey(item.id)
}

async function openSpace(item: NeedsYouItem): Promise<void> {
  if (!item.spaceId) return
  sideChat.close()
  if (!(await strip.enterSpace(item.spaceId))) return
  if (item.target.kind === 'conversation') {
    try {
      await layoutStore.openConversationPanel(item.target.conversationId, { spaceId: item.spaceId })
    } catch (err) {
      notifyError({ title: "Couldn't open the conversation", error: err })
    }
  }
}

async function onResume(conversationId: string, text: string): Promise<void> {
  try {
    await sendOrQueue(conversationId, {
      id: crypto.randomUUID(),
      agentPrompt: text,
      text,
      displayContent: text,
      queuedAt: new Date().toISOString()
    })
  } catch (err) {
    notifyError({ title: "Couldn't resume the agent", error: err })
  }
}

function onLost(conversationId: string, text: string): void {
  chatStore.setDraftFor(conversationId, text)
}

const deciding = ref(false)
async function decideFallback(item: NeedsYouItem, allow: boolean): Promise<void> {
  if (item.target.kind !== 'conversation' || deciding.value) return
  deciding.value = true
  try {
    const delivery = await chatStore.decidePermission(item.target.conversationId, item.id, allow)
    if (delivery === 'resume') {
      chatStore.setDraftFor(item.target.conversationId, toolResumeText(item.target.toolName, allow))
      notifyError({
        title: 'The agent had stopped waiting',
        description: `Its ${item.target.toolName} call timed out before your answer. Open the space to send the note in its composer.`
      })
    } else if (delivery === 'lost') {
      notifyError({
        title: `Couldn't ${allow ? 'allow' : 'deny'} ${item.target.toolName}`,
        description: "The agent's session has ended."
      })
    }
  } finally {
    deciding.value = false
  }
}
</script>
