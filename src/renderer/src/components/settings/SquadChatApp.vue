<template>
  <!-- The Discord page: the switch, then, only while it's on, the bot, the pairing, and whether its
       buttons answer asks. Every row shows under a search: the Squad list already narrowed it. -->
  <div class="space-y-2">
    <UFormField
      :id="settingRowId('familiar.connector.enabled')"
      :label="label('familiar.connector.enabled')"
      :description="desc('familiar.connector.enabled')"
    >
      <USwitch v-model="enabled" />
    </UFormField>

    <template v-if="enabled">
      <UFormField
        :id="settingRowId('familiar.connector.discord.token')"
        :label="label('familiar.connector.discord.token')"
        :description="desc('familiar.connector.discord.token')"
      >
        <SecretInput
          secret-key="familiar.connector.discord.token"
          placeholder="Paste bot token"
        />
      </UFormField>

      <UFormField
        :id="settingRowId('squad.discord.connection')"
        :label="searchEntry('squad.discord.connection')?.label"
        :description="searchEntry('squad.discord.connection')?.description"
      >
        <div class="flex flex-wrap items-center justify-end gap-2">
          <StatusDot
            :status="status.dot"
            :label="status.text"
          />
          <span class="text-sm whitespace-nowrap">
            {{ status.text
            }}<span
              v-if="chat?.bot"
              class="text-muted"
            >
              · {{ chat.bot.name }}</span
            >
          </span>
          <UButton
            v-if="chat?.bot"
            label="Invite bot"
            icon="i-tabler-user-plus"
            color="neutral"
            variant="subtle"
            size="sm"
            @click="openInvite"
          />
        </div>
      </UFormField>
      <UAlert
        v-if="problem"
        color="error"
        variant="subtle"
        icon="i-tabler-alert-circle"
        title="The chat app can't connect"
        :description="problem"
        :actions="[
          {
            label: 'Retry',
            icon: 'i-tabler-refresh',
            color: 'neutral',
            variant: 'subtle',
            loading: busy === 'retry',
            onClick: retry
          }
        ]"
      />

      <UFormField
        :id="settingRowId('squad.discord.pairing')"
        :label="searchEntry('squad.discord.pairing')?.label"
        :description="searchEntry('squad.discord.pairing')?.description"
      >
        <div
          v-if="chat?.paired"
          class="flex flex-wrap items-center justify-end gap-2"
        >
          <UBadge
            label="Paired"
            color="success"
            variant="subtle"
            icon="i-tabler-link"
          />
          <span class="text-sm text-muted">since {{ pairedSince }}</span>
          <UButton
            label="Send test"
            icon="i-tabler-send"
            color="neutral"
            variant="subtle"
            size="sm"
            :loading="busy === 'test'"
            @click="sendTest"
          />
          <UButton
            label="Unpair"
            icon="i-tabler-unlink"
            color="error"
            variant="ghost"
            size="sm"
            :loading="busy === 'unpair'"
            @click="unpairOpen = true"
          />
        </div>
        <div
          v-else-if="chat?.pending"
          class="space-y-2"
        >
          <div class="flex flex-wrap items-center justify-end gap-2">
            <UInput
              :model-value="pairCommand"
              readonly
              class="w-64 font-mono"
            />
            <UButton
              label="Copy"
              icon="i-tabler-copy"
              color="neutral"
              variant="subtle"
              size="sm"
              @click="copyPairCommand"
            />
            <UButton
              label="New code"
              icon="i-tabler-refresh"
              color="neutral"
              variant="ghost"
              size="sm"
              :loading="busy === 'pair'"
              @click="pair"
            />
          </div>
          <p class="text-xs text-muted text-right">
            Run it in your Familiars' channel. The code works once, for {{ pendingLeft }}.
          </p>
        </div>
        <UButton
          v-else
          label="Pair"
          icon="i-tabler-link"
          color="neutral"
          variant="subtle"
          :loading="busy === 'pair'"
          :disabled="chat?.state !== 'connected'"
          @click="pair"
        />
      </UFormField>

      <UFormField
        :id="settingRowId('familiar.connector.answerAsks')"
        :label="label('familiar.connector.answerAsks')"
        :description="desc('familiar.connector.answerAsks')"
      >
        <USwitch v-model="answerAsks" />
      </UFormField>
    </template>

    <UModal
      v-model:open="unpairOpen"
      title="Unpair the chat app?"
      description="Your Familiars stop posting to the paired channel, and its buttons stop answering, until you pair again."
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            label="Cancel"
            color="neutral"
            variant="ghost"
            @click="unpairOpen = false"
          />
          <UButton
            label="Unpair"
            color="error"
            @click="unpair"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { searchEntry } from '@renderer/composables/useSettingsSearch'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useBusyAction } from '@renderer/composables/useBusyAction'
import { connectorStatus, type FamiliarConnector } from '@renderer/composables/useFamiliarConnector'
import { useSettingsStore } from '@renderer/stores/settings'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
import SecretInput from './SecretInput.vue'
import StatusDot from './StatusDot.vue'

const props = defineProps<{
  /** The Squad tab's one status reader, shared with the Discord row. */
  connector: FamiliarConnector
}>()

const { label, desc } = useSettingsFields({})
const settingsStore = useSettingsStore()
const toast = useToast()
const { chat, clock, refresh } = props.connector

const enabled = computed({
  get: () => settingsStore.get('familiar.connector.enabled') as boolean,
  set: (on: boolean) => {
    void settingsStore.set('familiar.connector.enabled', on).then((saved) => {
      if (saved) void refresh()
    })
  }
})

const answerAsks = computed({
  get: () => settingsStore.get('familiar.connector.answerAsks') as boolean,
  set: (on: boolean) => {
    void settingsStore.set('familiar.connector.answerAsks', on).then((saved) => {
      if (saved) void refresh()
    })
  }
})

const { busy, run } = useBusyAction()
const unpairOpen = ref(false)

const status = computed(() =>
  connectorStatus(chat.value, enabled.value, !!settingsStore.get('familiar.enabled'))
)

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

function retry(): Promise<boolean> {
  return run('retry', "Couldn't reconnect the chat app", async () => {
    await window.api.familiarConnectorRetry()
    await refresh()
  })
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
      icon: 'i-tabler-send',
      color: 'success'
    })
  })
}

function unpair(): Promise<boolean> {
  unpairOpen.value = false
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
  await openExternal(url)
}
</script>
