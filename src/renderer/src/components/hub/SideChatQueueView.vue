<template>
  <!-- Needs-You Queue view inside HubSideChat: steps through waiting space blockers and Familiar
       asks one at a time, advancing automatically when resolved and auto-closing when empty. -->
  <div class="flex h-full min-h-0 flex-col">
    <header class="flex shrink-0 items-center gap-1.5 border-b border-default px-3 py-2">
      <UIcon
        name="i-tabler-alert-circle"
        class="size-4 shrink-0 text-warning"
      />
      <h2 class="type-item-title text-highlighted">Needs you</h2>
      <template v-if="ordered.length">
        <span
          class="text-xs text-muted"
          aria-hidden="true"
          >·</span
        >
        <span
          class="text-xs tabular-nums text-muted"
          data-queue-counter
        >
          {{ current.index + 1 }} of {{ ordered.length }}
        </span>
      </template>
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
              {{ itemOwnerLabel(currentItem) }}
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
          ref="promptRef"
          :requests="[livePermissionRequest]"
          :conversation-id="currentItem.target.conversationId"
          :background="true"
          :show-option-hotkeys="true"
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

    <footer
      v-if="currentItem"
      class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-default px-3 py-1.5 text-xs text-muted"
      data-queue-hotkeys
    >
      <span
        v-if="hotkeyLegend"
        class="inline-flex items-center gap-1"
      >
        <UKbd
          :value="hotkeyLegend.keys"
          size="sm"
        />
        <span>{{ hotkeyLegend.label }}</span>
      </span>
      <span
        v-if="ordered.length > 1"
        class="inline-flex items-center gap-1"
      >
        <UKbd
          value="S"
          size="sm"
        />
        <span>skip</span>
      </span>
      <span class="inline-flex items-center gap-1">
        <UKbd
          value="Esc"
          size="sm"
        />
        <span>close</span>
      </span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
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
import { useLayoutStore } from '@renderer/stores/layout'
import { notifyError } from '@renderer/utils/notifyError'
import { timeAgo } from '@renderer/utils/timeAgo'

const props = withDefaults(
  defineProps<{
    currentKey?: string | null
    skippedKeys?: string[]
  }>(),
  { currentKey: undefined, skippedKeys: undefined }
)

const sideChat = useHubSideChat()
const needsYou = useNeedsYou()
const strip = useSpacesStrip()
const chatStore = useChatStore()
const layoutStore = useLayoutStore()
const resolver = useInlinePermissionResolve({ background: true })

const effectiveSkippedKeys = computed<string[]>(() => {
  if (props.skippedKeys !== undefined) return props.skippedKeys
  return sideChat.target.value?.kind === 'queue' ? sideChat.target.value.skippedKeys : []
})

const explicitCurrentKey = computed<string | null>(() => {
  if (props.currentKey !== undefined) return props.currentKey
  return sideChat.target.value?.kind === 'queue' ? (sideChat.target.value.currentKey ?? null) : null
})

// Pin the item currently on screen so resolving a *different* item elsewhere never jumps the view.
// When the active item itself resolves, it drops out of `ordered` and advances to the next head.
const pinnedKey = ref<string | null>(explicitCurrentKey.value)

watch(explicitCurrentKey, (next) => {
  if (next) pinnedKey.value = next
})

const ordered = computed(() => orderQueueItems(needsYou.value, effectiveSkippedKeys.value))

const current = computed(() => {
  const targetKey = explicitCurrentKey.value ?? pinnedKey.value
  return resolveQueueCurrent(ordered.value, targetKey)
})
const currentItem = computed(() => current.value.item)

watch(
  currentItem,
  (item) => {
    pinnedKey.value = item?.id ?? null
  },
  { immediate: true }
)

watch(
  () => ordered.value.length,
  (next, prev) => {
    if (prev !== undefined && prev > 0 && next === 0) {
      sideChat.close()
    }
  }
)

const promptRef = ref<InstanceType<typeof ChatPermissionPrompt> | null>(null)

const livePermissionRequest = computed<PermissionRequest | null>(() => {
  const item = currentItem.value
  if (!item || item.target.kind !== 'conversation') return null
  return (
    chatStore.getPermissionsFor(item.target.conversationId).find((r) => r.requestId === item.id) ??
    item.permissionRequest ??
    null
  )
})

const hotkeyLegend = computed<{ keys: string; label: string } | null>(() => {
  const req = livePermissionRequest.value
  if (!req) return null
  if (req.toolName === 'AskUserQuestion') return { keys: '1–4', label: 'pick' }
  if (req.toolName === 'ExitPlanMode') return { keys: '1–2', label: 'approve / reject' }
  return null
})

function spaceName(id: string): string {
  return strip.registry.entries.value.find((e) => e.id === id)?.name ?? 'Hub'
}

function itemOwnerLabel(item: NeedsYouItem): string {
  if (item.spaceId) return spaceName(item.spaceId)
  if (item.target.kind === 'squad') return item.target.ask.familiar?.name ?? 'Routing'
  return 'Hub'
}

function skipCurrent(): void {
  const item = currentItem.value
  if (!item) return
  pinnedKey.value = null
  sideChat.skipQueueKey(item.id)
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false
  const tag = el.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (el.isContentEditable) return true
  return !!el.closest('[contenteditable="true"], [contenteditable=""]')
}

function onKeydown(e: KeyboardEvent): void {
  if (e.defaultPrevented) return
  if (sideChat.target.value && sideChat.target.value.kind !== 'queue') return
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (isEditableElement(e.target) || isEditableElement(document.activeElement)) return

  if (e.key === 'Escape') {
    e.preventDefault()
    sideChat.close()
    return
  }

  if ((e.key === 's' || e.key === 'S') && ordered.value.length > 1) {
    e.preventDefault()
    skipCurrent()
    return
  }

  if (!e.shiftKey && (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4')) {
    const digit = Number(e.key) as 1 | 2 | 3 | 4
    if (promptRef.value?.triggerHotkey(digit)) {
      e.preventDefault()
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
})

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
