<template>
  <RemoteThread
    v-if="open"
    :key="open.key"
    :conversation-id="open.id"
    :title="open.title"
    :can-act="canAct"
    @back="open = null"
    @created="onThreadCreated"
  />

  <RemoteSpaces
    v-else-if="picking && session"
    :current="space"
    :live="session.spaces"
    :can-act="canAct"
    @switch="(id) => $emit('switch-space', id)"
    @close="picking = false"
  />

  <div
    v-else
    class="flex flex-col overflow-hidden"
  >
    <header
      class="flex shrink-0 items-center justify-between gap-2 border-b border-default px-4 py-3"
    >
      <div class="min-w-0">
        <UButton
          v-if="session"
          color="neutral"
          variant="ghost"
          size="sm"
          trailing-icon="i-tabler-chevron-down"
          class="-ml-2 max-w-[55vw]"
          aria-label="Switch space"
          :ui="{ label: 'truncate' }"
          @click="picking = true"
        >
          {{ spaceName }}
        </UButton>
        <h1
          v-else
          class="truncate px-1 text-sm font-semibold"
        >
          Kleron
        </h1>
        <p class="truncate px-1 text-xs text-muted">{{ subtitle }}</p>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <UButton
          v-if="canAct"
          icon="i-tabler-plus"
          color="primary"
          variant="soft"
          size="sm"
          aria-label="New chat"
          @click="startNewChat"
        >
          New
        </UButton>
        <UButton
          icon="i-tabler-logout"
          color="neutral"
          variant="ghost"
          size="sm"
          aria-label="Sign out of this desktop"
          @click="$emit('sign-out')"
        />
      </div>
    </header>

    <nav class="flex shrink-0 gap-1 border-b border-default px-2 py-1.5">
      <UButton
        v-for="option in TABS"
        :key="option.id"
        size="sm"
        :color="tab === option.id ? 'primary' : 'neutral'"
        :variant="tab === option.id ? 'subtle' : 'ghost'"
        :icon="option.icon"
        class="flex-1 justify-center"
        @click="tab = option.id"
      >
        {{ option.label }}
      </UButton>
    </nav>

    <RemoteFamiliars
      v-if="tab === 'familiars'"
      class="flex-1 overflow-hidden pb-[env(safe-area-inset-bottom)]"
      :can-act="canAct"
      @open-thread="openThread"
    />

    <div
      v-else
      class="flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]"
    >
      <div
        v-if="loading"
        class="flex items-center justify-center py-12"
      >
        <UIcon
          name="i-tabler-loader-2"
          class="size-5 animate-spin text-muted"
        />
      </div>

      <div
        v-else-if="loadError"
        class="p-4"
      >
        <UAlert
          icon="i-tabler-alert-triangle"
          color="error"
          variant="subtle"
          title="Could not load chats"
          :description="loadError"
          :actions="[{ label: 'Retry', color: 'neutral', onClick: load }]"
        />
      </div>

      <div
        v-else-if="conversations.length === 0"
        class="flex flex-col items-center gap-3 p-8 text-center"
      >
        <p class="text-sm text-muted">No chats in this project yet.</p>
        <UButton
          v-if="canAct"
          icon="i-tabler-plus"
          color="primary"
          variant="soft"
          size="sm"
          @click="startNewChat"
        >
          New chat
        </UButton>
      </div>

      <ul v-else>
        <li
          v-for="conversation in conversations"
          :key="conversation.id"
          class="border-b border-default last:border-0"
        >
          <button
            type="button"
            class="w-full px-4 py-3 text-left hover:bg-elevated"
            @click="openThread(conversation.id, conversation.title || 'Untitled')"
          >
            <p class="truncate text-sm font-medium">{{ conversation.title || 'Untitled' }}</p>
            <p class="truncate text-xs text-muted">
              {{ new Date(conversation.updatedAt).toLocaleString() }}
            </p>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The shell (spec-kleron-remote §3.5).
 *
 * This slice proves the bridge: the conversation list comes from
 * `window.api.chatListConversations()`, which is the renderer's own preload
 * method running against a desktop over HTTP. The thread view, which mounts the
 * renderer's chat components over the same bridge, is the next card (R0-6).
 *
 * No `stores/layout`, no Dockview, no panels — a phone has one screen at a time
 * and those stores assume a desktop grid.
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import type { Conversation } from '@shared/chatDb'
import type { RemoteSessionInfo } from '@shared/remote/types'
import { RemoteRefused } from '../shim/ipc'
import { remoteIpc } from '../shim/electron'
import RemoteThread from './RemoteThread.vue'
import RemoteFamiliars from './RemoteFamiliars.vue'
import RemoteSpaces from './RemoteSpaces.vue'

/** The space this client addresses (§3.8). Shown in the header, switched there. */
const props = defineProps<{ space: string }>()

defineEmits<{ 'sign-out': []; 'switch-space': [spaceId: string] }>()

/** The space screen is up, in place of the list (R1-6). */
const picking = ref(false)

const conversations = ref<Conversation[]>([])
/** The thread on screen, or null for the list. A phone shows one at a time. */
let nextThreadKey = 0
const open = ref<{ key: number; id: string | null; title: string } | null>(null)
/**
 * Chats or Familiars. Two tabs and no more: the phone is for picking a thread
 * back up and answering a Needs you, and D10 reserves the rest to the desk.
 */
const tab = ref<'chats' | 'familiars'>('chats')

function openThread(id: string, title: string): void {
  open.value = { key: ++nextThreadKey, id, title }
}

function startNewChat(): void {
  open.value = { key: ++nextThreadKey, id: null, title: 'New chat' }
}

function onThreadCreated(conv: { id: string; title: string }): void {
  if (open.value && open.value.id === null) {
    open.value = { ...open.value, id: conv.id, title: conv.title }
  }
  void load()
}
const session = ref<RemoteSessionInfo | null>(null)
const loadError = ref<string | null>(null)
const loading = ref(true)
let stopWatching: (() => void) | null = null

const TABS = [
  { id: 'chats', label: 'Chats', icon: 'i-tabler-messages' },
  { id: 'familiars', label: 'Familiars', icon: 'i-tabler-sparkles' }
] as const

/** The space the header names: its own name while the bridge knows it. */
const spaceName = computed(
  () => session.value?.spaces.find((entry) => entry.id === props.space)?.name ?? 'This space'
)

const subtitle = computed(() => {
  if (!session.value) return 'Connected'
  // The space's own name is on the picker above, so this line carries what the
  // picker cannot: whether anyone is at the desk.
  const desktop = session.value.desktopName
  return session.value.windowOpen ? desktop : `${desktop} · desktop window closed`
})

async function load(): Promise<void> {
  try {
    conversations.value = await window.api.chatListConversations()
    loadError.value = null
  } catch (err) {
    // A refusal means this build asked for something remote cannot do, which is
    // a bug to fix here rather than something to retry; anything else is the
    // connection, and the banner is already saying so.
    loadError.value =
      err instanceof RemoteRefused
        ? `${err.channel} is not available remotely`
        : err instanceof Error
          ? err.message
          : String(err)
  } finally {
    loading.value = false
  }
}

/**
 * Whether this device may act, not only read.
 *
 * Pairing hands out `read` (D11), so this is false by default and the
 * Familiars tab shows what is waiting without buttons that would 403.
 * Unknown until `/session` answers; treated as read until then.
 */
const canAct = computed(() => session.value?.device.scope === 'control')

onMounted(async () => {
  await load()
  // `/session` is the gateway's own route rather than an IPC channel: the
  // desktop has no notion of "the device asking", so nothing in the contract
  // carries it. Failing to read it is not worth a toast — the subtitle stays
  // generic and the device is treated as read-only, which is the safe way to
  // be wrong.
  remoteIpc()
    ?.session()
    .then((info) => {
      session.value = info
    })
    .catch((err: unknown) => {
      console.warn('[remote-client] could not read the session', err)
    })
  stopWatching = window.api.onChatGroupsChanged(() => void load())
})

onUnmounted(() => stopWatching?.())
</script>
