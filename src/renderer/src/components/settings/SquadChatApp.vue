<template>
  <!-- The squad's chat app (spec-familiar-squad §8, U30, U31): the bot, the
       pairing, and whether its buttons answer asks. -->
  <div
    v-show="anyVis(...CHAT_KEYS)"
    class="space-y-6"
  >
    <div>
      <p class="type-section-label text-muted">Chat app</p>
      <p class="type-supporting text-muted">
        Each Familiar posts in a private Discord channel under its own name and avatar, and its asks
        come with buttons. Discord can read what's posted there: bot chats aren't end-to-end
        encrypted.
      </p>
    </div>

    <UFormField
      v-show="vis('familiar.connector.enabled')"
      :label="label('familiar.connector.enabled')"
      :description="META['familiar.connector.enabled']"
    >
      <USwitch v-model="enabled" />
    </UFormField>

    <UFormField
      v-show="vis('familiar.connector.discord.token')"
      :label="label('familiar.connector.discord.token')"
      description="From the Discord Developer Portal: New Application, then Bot → Reset Token. Turn on the Message Content intent on the same page. A new token unpairs. Never shown back after save."
    >
      <SecretInput
        secret-key="familiar.connector.discord.token"
        placeholder="Paste bot token"
      />
    </UFormField>

    <UFormField
      v-show="!filter"
      label="Connection"
      description="Invite the bot to a server only you are in, and give it a channel. The invite asks for Manage Webhooks, so each Familiar can post as itself."
    >
      <div class="flex flex-wrap items-center gap-2">
        <UBadge
          :label="badge.label"
          :color="badge.color"
          :icon="badge.icon"
          variant="subtle"
        />
        <span
          v-if="chat?.bot"
          class="text-sm text-muted"
        >
          as {{ chat.bot.name }}
        </span>
        <UButton
          v-if="chat?.bot"
          label="Invite bot"
          icon="i-lucide-user-plus"
          color="neutral"
          variant="subtle"
          size="sm"
          @click="openInvite"
        />
      </div>
      <p
        v-if="problem"
        class="mt-1 text-xs text-error"
      >
        {{ problem }}
      </p>
    </UFormField>

    <UFormField
      v-show="!filter"
      label="Pairing"
      :description="
        chat?.paired
          ? 'Only you, in the paired channel, can answer. Everyone and everywhere else is ignored.'
          : 'Press Pair, then run the command it shows in the channel the squad should use.'
      "
    >
      <div
        v-if="chat?.paired"
        class="flex flex-wrap items-center gap-2"
      >
        <UBadge
          label="Paired"
          color="success"
          variant="subtle"
          icon="i-lucide-link"
        />
        <span class="text-sm text-muted">since {{ pairedSince }}</span>
        <UButton
          label="Send test"
          icon="i-lucide-send"
          color="neutral"
          variant="subtle"
          size="sm"
          :loading="busy === 'test'"
          @click="sendTest"
        />
        <UButton
          label="Unpair"
          icon="i-lucide-unlink"
          color="error"
          variant="ghost"
          size="sm"
          :loading="busy === 'unpair'"
          @click="unpair"
        />
      </div>
      <div
        v-else-if="chat?.pending"
        class="space-y-2"
      >
        <div class="flex flex-wrap items-center gap-2">
          <UInput
            :model-value="pairCommand"
            readonly
            class="w-64 font-mono"
          />
          <UButton
            label="Copy"
            icon="i-lucide-copy"
            color="neutral"
            variant="subtle"
            size="sm"
            @click="copyPairCommand"
          />
          <UButton
            label="New code"
            icon="i-lucide-refresh-cw"
            color="neutral"
            variant="ghost"
            size="sm"
            :loading="busy === 'pair'"
            @click="pair"
          />
        </div>
        <p class="text-xs text-muted">
          Run it in the squad's channel. The code works once, for {{ pendingLeft }}.
        </p>
      </div>
      <UButton
        v-else
        label="Pair"
        icon="i-lucide-link"
        color="neutral"
        variant="subtle"
        :loading="busy === 'pair'"
        :disabled="chat?.state !== 'connected'"
        @click="pair"
      />
    </UFormField>

    <UFormField
      v-show="vis('familiar.connector.answerAsks')"
      :label="label('familiar.connector.answerAsks')"
      :description="META['familiar.connector.answerAsks']"
    >
      <USwitch v-model="answerAsks" />
    </UFormField>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SETTINGS_METADATA } from '@shared/settings'
import type { FamiliarConnectorStatus } from '@shared/familiar/types'
import type { SettingsSchema } from '@shared/settings/schema'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSecretsStatus } from '@renderer/composables/useSecretsStatus'
import { useBusyAction } from '@renderer/composables/useBusyAction'
import { useSettingsStore } from '@renderer/stores/settings'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import SecretInput from './SecretInput.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)
const settingsStore = useSettingsStore()
const toast = useToast()

/** The group's rows, so its heading hides with them under a search. */
const CHAT_KEYS = [
  'familiar.connector.enabled',
  'familiar.connector.discord.token',
  'familiar.connector.answerAsks'
] as const

const META = Object.fromEntries(
  CHAT_KEYS.map((key) => [key, SETTINGS_METADATA.find((s) => s.key === key)?.description])
) as Record<(typeof CHAT_KEYS)[number], string | undefined>

function save<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): Promise<void> {
  return settingsStore.set(key, value).catch((error) => {
    notifyError({ title: `Couldn't save ${label(key)}`, error })
    throw error
  })
}

const enabled = computed({
  get: () => settingsStore.get('familiar.connector.enabled') as boolean,
  set: (on: boolean) => {
    save('familiar.connector.enabled', on)
      .then(refresh)
      .catch(() => {})
  }
})

const answerAsks = computed({
  get: () => settingsStore.get('familiar.connector.answerAsks') as boolean,
  set: (on: boolean) => {
    save('familiar.connector.answerAsks', on).catch(() => {})
  }
})

const chat = ref<FamiliarConnectorStatus | null>(null)
const clock = ref(Date.now())
const { busy, run } = useBusyAction()

const BADGES: Record<
  FamiliarConnectorStatus['state'],
  { label: string; color: 'neutral' | 'warning' | 'success' | 'error'; icon: string }
> = {
  off: { label: 'Off', color: 'neutral', icon: 'i-lucide-circle-off' },
  connecting: { label: 'Connecting', color: 'warning', icon: 'i-lucide-loader' },
  connected: { label: 'Connected', color: 'success', icon: 'i-lucide-circle-check' },
  error: { label: 'Error', color: 'error', icon: 'i-lucide-circle-alert' }
}

const badge = computed(() => BADGES[chat.value?.state ?? 'off'])

const problem = computed(
  () => chat.value?.tokenError ?? (chat.value?.state === 'error' ? chat.value.message : undefined)
)

const pairCommand = computed(() => `/pair code:${chat.value?.pending?.code ?? ''}`)

const pendingLeft = computed(() => {
  const ms = Math.max(0, (chat.value?.pending?.expiresAt ?? 0) - clock.value)
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
})

const pairedSince = computed(() =>
  chat.value?.paired ? new Date(chat.value.paired.pairedAt).toLocaleString() : ''
)

/** Read the chat app's state. Quiet on failure: it's a poll, and the squad may be off. */
async function refresh(): Promise<void> {
  if (!settingsStore.get('familiar.enabled')) {
    chat.value = null
    return
  }
  const before = chat.value?.pending ?? null
  try {
    chat.value = await window.api.familiarConnectorStatus()
  } catch {
    chat.value = null
    return
  }
  const after = chat.value
  if (before && !after.pending && !after.paired && Date.now() >= before.expiresAt) {
    notifyError({
      title: 'The pairing code ran out',
      description: 'Press Pair for a new code, then run /pair in the channel within 10 minutes.'
    })
  }
}

function pair(): Promise<boolean> {
  return run('pair', "Couldn't start pairing", async () => {
    await window.api.familiarConnectorPair()
    await refresh()
  })
}

function sendTest(): Promise<boolean> {
  return run('test', "Couldn't send the chat app test", async () => {
    await window.api.familiarConnectorTest()
    toast.add({
      title: 'Test message sent',
      description:
        'Each Familiar says hello as itself. Tap a button on the test to check it comes back.',
      icon: 'i-lucide-send',
      color: 'success'
    })
  })
}

function unpair(): Promise<boolean> {
  return run('unpair', "Couldn't unpair the chat app", async () => {
    await window.api.familiarConnectorUnpair()
    await refresh()
  })
}

async function copyPairCommand(): Promise<void> {
  if (!(await copyToClipboard(pairCommand.value))) {
    notifyError({
      title: "Couldn't copy the command",
      description: 'The clipboard refused the write. Type it in Discord by hand.'
    })
  }
}

async function openInvite(): Promise<void> {
  const url = chat.value?.bot?.inviteUrl
  if (!url) return
  try {
    await window.api.openExternal(url)
  } catch (error) {
    notifyError({
      title: "Couldn't open the invite link",
      error,
      description: 'Your browser did not open. Try again, or check the default browser setting.'
    })
  }
}

// A new token reconnects in main; read the state again once it's saved.
const secrets = useSecretsStatus()
watch(
  () => secrets.value?.configured['familiar.connector.discord.token'],
  () => void refresh()
)
watch(
  () => settingsStore.get('familiar.enabled'),
  () => void refresh()
)

// Connecting, and an open code, change without a broadcast: poll while either lasts.
let timer: ReturnType<typeof setInterval> | null = null
let ticks = 0
function tick(): void {
  clock.value = Date.now()
  const c = chat.value
  if (!c || (c.state !== 'connecting' && !c.pending)) return
  const expired = !!c.pending && clock.value >= c.pending.expiresAt
  if (expired || ++ticks % 3 === 0) void refresh()
}

let unsubscribe: (() => void) | null = null

onMounted(() => {
  void refresh()
  timer = setInterval(tick, 1000)
  unsubscribe = window.api.onFamiliarChanged((change) => {
    if (change.topic === 'connector') void refresh()
  })
})

onBeforeUnmount(() => {
  unsubscribe?.()
  if (timer) clearInterval(timer)
})
</script>
