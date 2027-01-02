<template>
  <SettingsSection section="notifications">
    <div class="space-y-8">
      <div v-show="vis('notifications.toastPosition')">
        <p class="type-section-label text-muted mb-4">In-app</p>
        <SettingsField setting-key="notifications.toastPosition">
          <SettingControl
            setting-key="notifications.toastPosition"
            :items="TOAST_POSITION_ITEMS"
          />
        </SettingsField>
      </div>

      <div v-show="anyVis(...DESKTOP_KEYS)">
        <p class="type-section-label text-muted mb-4">Desktop</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('notifications.os.enabled')"
            setting-key="notifications.os.enabled"
          >
            <USwitch v-model="osEnabled" />
          </SettingsField>

          <SettingsBanner
            :show="isMac()"
            tone="warning"
            placement="inline"
            description="Unsigned macOS builds can't show desktop notifications yet, so they fall back to in-app toasts."
          />

          <div
            class="space-y-4"
            :class="{ 'opacity-40 pointer-events-none': !osEnabled }"
          >
            <SettingsField
              v-show="vis('notifications.os.when')"
              setting-key="notifications.os.when"
            >
              <SettingControl
                setting-key="notifications.os.when"
                :items="WHEN_ITEMS"
                width-class="w-64"
              />
            </SettingsField>

            <SettingsField
              v-for="field in TYPE_FIELDS"
              v-show="vis(field.os)"
              :key="field.type"
              :setting-key="field.os"
              :help="field.description"
            >
              <USwitch
                :model-value="settingsStore.get(field.os)"
                @update:model-value="settingsStore.set(field.os, $event)"
              />
            </SettingsField>
          </div>

          <SettingsField
            label="Test"
            help="Send one desktop notification now regardless of rules above (and pushes if phone notifications are on)."
          >
            <UButton
              label="Send test"
              icon="i-tabler-bell-ringing"
              color="neutral"
              variant="outline"
              @click="sendTestNotification"
            />
          </SettingsField>
        </div>
      </div>

      <div v-show="anyVis(...PHONE_KEYS)">
        <p class="type-section-label text-muted mb-4">Phone (ntfy)</p>
        <div class="space-y-4">
          <SettingsField
            v-show="vis('notifications.ntfy.enabled')"
            setting-key="notifications.ntfy.enabled"
          >
            <USwitch v-model="ntfyEnabled" />
          </SettingsField>

          <div
            class="space-y-4"
            :class="{ 'opacity-40 pointer-events-none': !ntfyEnabled }"
          >
            <SettingsField
              v-show="vis('notifications.ntfy.when')"
              setting-key="notifications.ntfy.when"
            >
              <SettingControl
                setting-key="notifications.ntfy.when"
                :items="NTFY_WHEN_ITEMS"
                width-class="w-64"
              />
            </SettingsField>

            <SettingsField
              v-for="field in TYPE_FIELDS"
              v-show="vis(field.ntfy)"
              :key="field.type"
              :setting-key="field.ntfy"
              :help="field.description"
            >
              <USwitch
                :model-value="settingsStore.get(field.ntfy)"
                @update:model-value="settingsStore.set(field.ntfy, $event)"
              />
            </SettingsField>
          </div>

          <SettingsField
            v-show="vis('notifications.ntfy.server')"
            setting-key="notifications.ntfy.server"
          >
            <SecretInput
              secret-key="notifications.ntfy.server"
              :placeholder="NTFY_SERVER_PLACEHOLDER"
            />
          </SettingsField>

          <SettingsField
            v-show="vis('notifications.ntfy.topic')"
            setting-key="notifications.ntfy.topic"
          >
            <SecretInput
              secret-key="notifications.ntfy.topic"
              placeholder="kleron-a-long-random-name"
            />
          </SettingsField>

          <SettingsField
            v-show="vis('notifications.ntfy.token')"
            setting-key="notifications.ntfy.token"
          >
            <SecretInput
              secret-key="notifications.ntfy.token"
              placeholder="Paste access token"
            />
          </SettingsField>

          <SettingsField
            v-show="!filter"
            label="Test"
            help="Send one push using the saved server and topic to verify your phone receives it."
          >
            <UButton
              label="Send test"
              icon="i-tabler-send"
              color="neutral"
              variant="outline"
              :loading="testingPush"
              @click="sendPushTest"
            />
          </SettingsField>
        </div>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { isMac } from '@shared/platform'
import { ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import { sendTestNotification } from '@renderer/utils/testNotification'
import type { NotificationType } from '@shared/notifications'
import SecretInput from './SecretInput.vue'
import SettingsBanner from './SettingsBanner.vue'
import SettingsField from './SettingsField.vue'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis } = useSettingsFields(props)

const settingsStore = useSettingsStore()

// URLs in component props stay in script: vue-tsc 3.3.12+ turns the `//` into a
// comment and stops type-checking the rest of the template (vuejs/language-tools#6322).
const NTFY_SERVER_PLACEHOLDER = 'https://ntfy.sh'

// Every macOS build is unsigned until release CI signs them, and since Electron 44 those can't
// show notifications.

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
    description: 'A permission prompt or a question from an agent is waiting on you.'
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
      "Your Familiars' pings. Settings → Familiars → Pings picks which: needs you, brief, done and stuck."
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

const osEnabled = settingModel('notifications.os.enabled')
const ntfyEnabled = settingModel('notifications.ntfy.enabled')

const testingPush = ref(false)

async function sendPushTest(): Promise<void> {
  testingPush.value = true
  try {
    await window.api.notificationNtfyTest()
    useToast().add({
      title: 'Test push sent',
      description: 'It should reach your phone within a few seconds.',
      icon: 'i-tabler-send',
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
