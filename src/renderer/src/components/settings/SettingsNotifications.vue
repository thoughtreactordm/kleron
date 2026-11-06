<template>
  <SettingsSection section="notifications">
    <div class="space-y-8">
      <!-- In-app -->
      <div v-show="vis('notifications.toastPosition')">
        <p class="type-section-label text-muted mb-4">In-app</p>
        <UFormField
          :label="label('notifications.toastPosition')"
          description="Where in-app toasts appear on screen. This applies to every toast, not only wellbeing reminders."
        >
          <USelect
            v-model="toastPosition"
            :items="TOAST_POSITION_ITEMS"
            value-key="value"
            class="w-48"
          />
        </UFormField>
      </div>

      <!-- Desktop -->
      <div v-show="anyVis(...DESKTOP_KEYS)">
        <p class="type-section-label text-muted mb-4">Desktop</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('notifications.os.enabled')"
            :label="label('notifications.os.enabled')"
            description="Raise an OS notification when something needs you while you're not looking at Kleron. Failed actions you started always show, whatever is set here."
          >
            <template #hint>
              <SettingTierBadge setting-key="notifications.os.enabled" />
            </template>
            <USwitch v-model="osEnabled" />
          </UFormField>

          <UAlert
            v-if="isMac"
            color="warning"
            variant="subtle"
            icon="i-lucide-info"
            description="Unsigned macOS builds can't show desktop notifications yet, so these fall back to in-app toasts."
          />

          <div
            class="space-y-4"
            :class="{ 'opacity-40 pointer-events-none': !osEnabled }"
          >
            <UFormField
              v-show="vis('notifications.os.when')"
              :label="label('notifications.os.when')"
              description="Another app or another workspace counts as not focused, even while Kleron's window is still on screen."
            >
              <USelect
                v-model="osWhen"
                :items="WHEN_ITEMS"
                value-key="value"
                class="w-64"
              />
            </UFormField>

            <UFormField
              v-for="field in TYPE_FIELDS"
              v-show="vis(field.os)"
              :key="field.type"
              :label="label(field.os)"
              :description="field.description"
            >
              <USwitch
                :model-value="settingsStore.get(field.os)"
                @update:model-value="settingsStore.set(field.os, $event)"
              />
            </UFormField>
          </div>

          <UFormField
            label="Test"
            description="Send one desktop notification now, whatever the settings above say. With phone notifications on, it pushes one too."
          >
            <UButton
              label="Send test"
              icon="i-lucide-bell-ring"
              color="neutral"
              variant="outline"
              @click="sendTestNotification"
            />
          </UFormField>
        </div>
      </div>

      <!-- Phone (ntfy, spec-notifications N3) -->
      <div v-show="anyVis(...PHONE_KEYS)">
        <p class="type-section-label text-muted mb-4">Phone (ntfy)</p>
        <div class="space-y-4">
          <UFormField
            v-show="vis('notifications.ntfy.enabled')"
            :label="label('notifications.ntfy.enabled')"
            description="Push events to your phone through ntfy or a relay that speaks its API. A push carries a type line, the agent and the project folder, never chat titles, prompts, output or file names. A Familiar project access can opt out in its form."
          >
            <template #hint>
              <SettingTierBadge setting-key="notifications.ntfy.enabled" />
            </template>
            <USwitch v-model="ntfyEnabled" />
          </UFormField>

          <div
            class="space-y-4"
            :class="{ 'opacity-40 pointer-events-none': !ntfyEnabled }"
          >
            <UFormField
              v-show="vis('notifications.ntfy.when')"
              :label="label('notifications.ntfy.when')"
              description="Away means the screen is locked or the system has been idle for 5 minutes. Where idle time can't be read, it means no Kleron window is focused."
            >
              <USelect
                v-model="ntfyWhen"
                :items="NTFY_WHEN_ITEMS"
                value-key="value"
                class="w-64"
              />
            </UFormField>

            <UFormField
              v-for="field in TYPE_FIELDS"
              v-show="vis(field.ntfy)"
              :key="field.type"
              :label="label(field.ntfy)"
              :description="field.description"
            >
              <USwitch
                :model-value="settingsStore.get(field.ntfy)"
                @update:model-value="settingsStore.set(field.ntfy, $event)"
              />
            </UFormField>
          </div>

          <UFormField
            v-show="vis('notifications.ntfy.server')"
            :label="label('notifications.ntfy.server')"
            description="The relay to publish to. Leave it empty for https://ntfy.sh, or give your own ntfy server's address. Never shown back after save."
          >
            <SecretInput
              secret-key="notifications.ntfy.server"
              placeholder="https://ntfy.sh"
            />
          </UFormField>

          <UFormField
            v-show="vis('notifications.ntfy.topic')"
            :label="label('notifications.ntfy.topic')"
            description="The topic your phone's ntfy app subscribes to. On a public server anyone who knows it can read it, so pick one that's hard to guess. Never shown back after save."
          >
            <SecretInput
              secret-key="notifications.ntfy.topic"
              placeholder="kleron-a-long-random-name"
            />
          </UFormField>

          <UFormField
            v-show="vis('notifications.ntfy.token')"
            :label="label('notifications.ntfy.token')"
            description="Only for a relay that needs one: sent as a bearer token. Never shown back after save."
          >
            <SecretInput
              secret-key="notifications.ntfy.token"
              placeholder="Paste access token"
            />
          </UFormField>

          <UFormField
            v-show="!filter"
            label="Test"
            description="Send one push with the saved server and topic, even while phone notifications are off, to check your phone gets it."
          >
            <UButton
              label="Send test"
              icon="i-lucide-send"
              color="neutral"
              variant="outline"
              :loading="testingPush"
              @click="sendPushTest"
            />
          </UFormField>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import { sendTestNotification } from '@renderer/utils/testNotification'
import type { NotificationType } from '@shared/notifications'
import type { SettingsSchema } from '@shared/settings/schema'
import SecretInput from './SecretInput.vue'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

// Every macOS build is unsigned until release CI signs them (WS16), and since
// Electron 44 those can't show notifications (spec-notifications §3.4).
const isMac = window.api.platform === 'darwin'

const TOAST_POSITION_ITEMS = [
  { label: 'Top Left', value: 'top-left' },
  { label: 'Top Center', value: 'top-center' },
  { label: 'Top Right', value: 'top-right' },
  { label: 'Bottom Left', value: 'bottom-left' },
  { label: 'Bottom Center', value: 'bottom-center' },
  { label: 'Bottom Right', value: 'bottom-right' }
]

const WHEN_ITEMS = [
  { label: "Only when Kleron isn't focused", value: 'unfocused' },
  { label: 'Always', value: 'always' }
]

const NTFY_WHEN_ITEMS = [
  { label: "When I'm away", value: 'away' },
  { label: "Only when Kleron isn't focused", value: 'unfocused' },
  { label: 'Always', value: 'always' }
]

/**
 * The per-type switches; each channel has its own key per type. Keys stay
 * literal so settings search can find each row on this tab.
 */
const TYPE_FIELDS: {
  type: NotificationType
  os: `notifications.os.${NotificationType}`
  ntfy: `notifications.ntfy.${NotificationType}`
  description: string
}[] = [
  {
    type: 'attention',
    os: 'notifications.os.attention',
    ntfy: 'notifications.ntfy.attention',
    description:
      'A permission prompt or a question from an agent waits on you, or Familiar needs an approval or parked a run.'
  },
  {
    type: 'turnComplete',
    os: 'notifications.os.turnComplete',
    ntfy: 'notifications.ntfy.turnComplete',
    description: 'A chat turn finished.'
  },
  {
    type: 'turnError',
    os: 'notifications.os.turnError',
    ntfy: 'notifications.ntfy.turnError',
    description: 'A chat turn ended in an agent error.'
  },
  {
    type: 'familiar',
    os: 'notifications.os.familiar',
    ntfy: 'notifications.ntfy.familiar',
    description:
      "Familiar's other notices: the brief, and on the phone a finished request. The tray badge counts them either way."
  },
  {
    type: 'wellbeing',
    os: 'notifications.os.wellbeing',
    ntfy: 'notifications.ntfy.wellbeing',
    description: 'Wellbeing reminders and dynamic timers.'
  }
]

const DESKTOP_KEYS = [
  'notifications.os.enabled',
  'notifications.os.when',
  ...TYPE_FIELDS.map((f) => f.os)
]

/** The Phone group's rows, so its heading hides with them under a search. */
const PHONE_KEYS = [
  'notifications.ntfy.enabled',
  'notifications.ntfy.when',
  ...TYPE_FIELDS.map((f) => f.ntfy),
  'notifications.ntfy.server',
  'notifications.ntfy.topic',
  'notifications.ntfy.token'
]

const toastPosition = computed({
  get: () => settingsStore.get('notifications.toastPosition'),
  set: (v: string) =>
    settingsStore.set(
      'notifications.toastPosition',
      v as SettingsSchema['notifications.toastPosition']
    )
})

const osEnabled = computed({
  get: () => settingsStore.get('notifications.os.enabled'),
  set: (v: boolean) => settingsStore.set('notifications.os.enabled', v)
})

const osWhen = computed({
  get: () => settingsStore.get('notifications.os.when'),
  set: (v: string) =>
    settingsStore.set('notifications.os.when', v as SettingsSchema['notifications.os.when'])
})

const ntfyEnabled = computed({
  get: () => settingsStore.get('notifications.ntfy.enabled'),
  set: (v: boolean) => settingsStore.set('notifications.ntfy.enabled', v)
})

const ntfyWhen = computed({
  get: () => settingsStore.get('notifications.ntfy.when'),
  set: (v: string) =>
    settingsStore.set('notifications.ntfy.when', v as SettingsSchema['notifications.ntfy.when'])
})

const testingPush = ref(false)

async function sendPushTest(): Promise<void> {
  testingPush.value = true
  try {
    await window.api.notificationNtfyTest()
    useToast().add({
      title: 'Test push sent',
      description: 'It should reach your phone within a few seconds.',
      icon: 'i-lucide-send',
      color: 'success'
    })
  } catch (error) {
    notifyError({
      title: "Couldn't send the test push",
      error,
      description: 'Check the server and topic, and the token if your relay needs one.'
    })
  } finally {
    testingPush.value = false
  }
}
</script>
