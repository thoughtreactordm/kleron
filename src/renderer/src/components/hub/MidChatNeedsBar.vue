<template>
  <!-- Secondary mid-chat Needs-You bar rendered above the composer in embedded Hub / Mission
       threads. Surfaces external waiting items from other spaces and Familiars so the user can
       clear blockers inline without leaving the current thread. -->
  <div
    v-if="currentItem"
    class="mb-2"
  >
    <!-- Collapsed single-line nudge -->
    <div
      v-if="!expanded"
      data-mid-chat-needs-bar="collapsed"
      class="flex items-center gap-2 rounded-xl border border-warning/25 bg-warning/5 px-3 py-1.5 text-xs"
    >
      <span
        class="size-1.5 shrink-0 rounded-full bg-warning"
        aria-hidden="true"
      />
      <p class="min-w-0 flex-1 truncate text-default">
        <span class="font-medium text-highlighted">{{ ownerLabel(currentItem) }}</span>
        <span class="mx-1 text-muted">·</span>
        <span>{{ currentItem.actionText || currentItem.label }}</span>
        <span
          v-if="ordered.length > 1"
          class="ms-1.5 tabular-nums text-muted"
          data-mid-chat-more
        >
          (+{{ ordered.length - 1 }} more)
        </span>
      </p>
      <div class="flex shrink-0 items-center gap-1">
        <UButton
          label="Answer here"
          size="xs"
          color="warning"
          variant="soft"
          data-mid-chat-answer-here
          @click="expanded = true"
        />
        <UButton
          label="Queue"
          size="xs"
          color="neutral"
          variant="ghost"
          trailing-icon="i-tabler-layout-sidebar-right"
          data-mid-chat-open-queue
          @click="openInSideQueue"
        />
      </div>
    </div>

    <!-- Expanded compact inline resolution card -->
    <div
      v-else
      data-mid-chat-needs-bar="expanded"
      class="flex flex-col gap-2.5 rounded-xl border border-default bg-default p-3.5 shadow-sm"
    >
      <div class="flex items-center gap-2">
        <span
          class="size-1.5 shrink-0 rounded-full bg-warning"
          aria-hidden="true"
        />
        <div class="min-w-0 flex-1">
          <div class="flex items-baseline gap-1.5">
            <span class="type-item-title truncate text-highlighted">
              {{ ownerLabel(currentItem) }}
            </span>
            <span
              class="shrink-0 text-xs tabular-nums text-muted"
              data-mid-chat-counter
            >
              {{ current.index + 1 }}/{{ ordered.length }}
            </span>
          </div>
          <p
            v-if="subContext(currentItem)"
            class="truncate text-xs text-muted"
          >
            {{ subContext(currentItem) }}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <UButton
            v-if="ordered.length > 1"
            label="Skip"
            size="xs"
            color="neutral"
            variant="ghost"
            data-mid-chat-skip
            @click="skipCurrent"
          />
          <UButton
            label="Side queue"
            size="xs"
            color="neutral"
            variant="ghost"
            trailing-icon="i-tabler-layout-sidebar-right"
            data-mid-chat-side-queue
            @click="openInSideQueue"
          />
          <UButton
            icon="i-tabler-x"
            aria-label="Collapse needs-you card"
            size="xs"
            color="neutral"
            variant="ghost"
            data-mid-chat-collapse
            @click="expanded = false"
          />
        </div>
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
        :background="true"
        @resume="onResume(currentItem.target.conversationId, $event)"
        @lost="onLost(currentItem.target.conversationId, $event)"
      />

      <div
        v-else
        class="flex flex-col gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3"
      >
        <p class="text-sm text-default">{{ currentItem.actionText || currentItem.label }}</p>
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
import {
  orderQueueItems,
  resolveQueueCurrent,
  useHubSideChat
} from '@renderer/composables/useHubSideChat'
import { useInlinePermissionResolve } from '@renderer/composables/useInlinePermissionResolve'
import { useNeedsYou, type NeedsYouItem } from '@renderer/composables/useNeedsYou'
import { useSpacesStrip } from '@renderer/composables/useSpacesStrip'
import { useChatStore } from '@renderer/stores/chat'

const props = withDefaults(
  defineProps<{
    excludeConversationId?: string | null
    excludeConversationIds?: string[]
    excludeJobIds?: string[]
  }>(),
  {
    excludeConversationId: null,
    excludeConversationIds: () => [],
    excludeJobIds: () => []
  }
)

const needsYou = useNeedsYou()
const strip = useSpacesStrip()
const sideChat = useHubSideChat()
const chatStore = useChatStore()
const resolver = useInlinePermissionResolve({ background: true })

const expanded = ref(false)
const skippedKeys = ref<string[]>([])
const pinnedKey = ref<string | null>(null)

const excludedJobSet = computed(() => new Set(props.excludeJobIds ?? []))
const excludedConvSet = computed(() => {
  const set = new Set(props.excludeConversationIds ?? [])
  if (props.excludeConversationId) set.add(props.excludeConversationId)
  return set
})

const externalItems = computed<NeedsYouItem[]>(() =>
  needsYou.value.filter((item) => {
    if (
      item.target.kind === 'conversation' &&
      excludedConvSet.value.has(item.target.conversationId)
    ) {
      return false
    }
    if (item.target.kind === 'squad') {
      const job = item.target.ask.job
      if (job?.id && excludedJobSet.value.has(job.id)) return false
      if (job?.chatId && excludedConvSet.value.has(job.chatId)) return false
    }
    return true
  })
)

const ordered = computed(() => orderQueueItems(externalItems.value, skippedKeys.value))
const current = computed(() => resolveQueueCurrent(ordered.value, pinnedKey.value))
const currentItem = computed(() => current.value.item)

watch(
  currentItem,
  (item) => {
    pinnedKey.value = item?.id ?? null
  },
  { immediate: true }
)

// Stay expanded while external items remain; only collapse automatically once the count reaches 0.
watch(
  () => ordered.value.length,
  (len) => {
    if (len === 0) {
      expanded.value = false
      skippedKeys.value = []
      pinnedKey.value = null
    }
  }
)

const livePermissionRequest = computed<PermissionRequest | null>(() => {
  const item = currentItem.value
  if (!item || item.target.kind !== 'conversation') return null
  return (
    chatStore.getPermissionsFor(item.target.conversationId).find((r) => r.requestId === item.id) ??
    item.permissionRequest ??
    null
  )
})

function spaceName(id: string): string {
  return strip.registry.entries.value.find((e) => e.id === id)?.name ?? 'Hub'
}

function ownerLabel(item: NeedsYouItem): string {
  if (item.target.kind === 'squad') {
    return item.target.ask.familiar?.name ?? (item.spaceId ? spaceName(item.spaceId) : 'Routing')
  }
  if (item.spaceId) return spaceName(item.spaceId)
  return item.context || 'Hub'
}

function subContext(item: NeedsYouItem): string {
  const owner = ownerLabel(item)
  if (item.target.kind === 'squad') {
    return item.spaceId ? spaceName(item.spaceId) : ''
  }
  return item.context && item.context !== owner ? item.context : ''
}

function skipCurrent(): void {
  const item = currentItem.value
  if (!item) return
  pinnedKey.value = null
  skippedKeys.value = [...skippedKeys.value.filter((k) => k !== item.id), item.id]
}

function openInSideQueue(): void {
  const key = currentItem.value?.id ?? null
  expanded.value = false
  sideChat.openQueue(key)
}

async function onResume(conversationId: string, text: string): Promise<void> {
  await resolver.resumeConversation(conversationId, text)
}

function onLost(conversationId: string, text: string): void {
  chatStore.setDraftFor(conversationId, text)
}

const deciding = ref(false)
async function decideFallback(item: NeedsYouItem, allow: boolean): Promise<void> {
  if (item.target.kind !== 'conversation' || deciding.value) return
  deciding.value = true
  try {
    await resolver.decideByRequestId(
      item.target.conversationId,
      item.id,
      item.target.toolName,
      allow
    )
  } finally {
    deciding.value = false
  }
}
</script>
