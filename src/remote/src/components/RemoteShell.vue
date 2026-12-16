<template>
  <RemoteThread
    v-if="open"
    :key="open.id"
    :conversation-id="open.id"
    :title="open.title"
    @back="open = null"
  />

  <div
    v-else
    class="flex flex-col overflow-hidden"
  >
    <header
      class="flex shrink-0 items-center justify-between gap-2 border-b border-default px-4 py-3"
    >
      <div class="min-w-0">
        <h1 class="truncate text-sm font-semibold">Kleron</h1>
        <p class="truncate text-xs text-muted">{{ subtitle }}</p>
      </div>
      <UButton
        icon="i-lucide-log-out"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-label="Sign out of this desktop"
        @click="$emit('sign-out')"
      />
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
          name="i-lucide-loader-circle"
          class="size-5 animate-spin text-muted"
        />
      </div>

      <div
        v-else-if="loadError"
        class="p-4"
      >
        <UAlert
          icon="i-lucide-triangle-alert"
          color="error"
          variant="subtle"
          title="Could not load chats"
          :description="loadError"
          :actions="[{ label: 'Retry', color: 'neutral', onClick: load }]"
        />
      </div>

      <p
        v-else-if="conversations.length === 0"
        class="p-8 text-center text-sm text-muted"
      >
        No chats in this project yet.
      </p>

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
import RemoteThread from './RemoteThread.vue'
import RemoteFamiliars from './RemoteFamiliars.vue'

defineEmits<{ 'sign-out': [] }>()

const conversations = ref<Conversation[]>([])
/** The thread on screen, or null for the list. A phone shows one at a time. */
const open = ref<{ id: string; title: string } | null>(null)
/**
 * Chats or Familiars. Two tabs and no more: the phone is for picking a thread
 * back up and answering a Needs you, and D10 reserves the rest to the desk.
 */
const tab = ref<'chats' | 'familiars'>('chats')

function openThread(id: string, title: string): void {
  open.value = { id, title }
}
const session = ref<RemoteSessionInfo | null>(null)
const loadError = ref<string | null>(null)
const loading = ref(true)
let stopWatching: (() => void) | null = null

const TABS = [
  { id: 'chats', label: 'Chats', icon: 'i-lucide-messages-square' },
  { id: 'familiars', label: 'Familiars', icon: 'i-lucide-sparkles' }
] as const

const subtitle = computed(() => {
  if (!session.value) return 'Connected'
  const project = session.value.projectName ?? 'no project open'
  return session.value.windowOpen ? project : `${project} · desktop window closed`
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

onMounted(async () => {
  await load()
  // `/session` is the gateway's own route rather than an IPC channel, so it is
  // read through the transport instead of `window.api`.
  stopWatching = window.api.onChatGroupsChanged(() => void load())
})

onUnmounted(() => stopWatching?.())
</script>
