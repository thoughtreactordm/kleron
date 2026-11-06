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
              v-for="type in TYPE_FIELDS"
              v-show="vis(type.key)"
              :key="type.key"
              :label="label(type.key)"
              :description="type.description"
            >
              <USwitch
                :model-value="settingsStore.get(type.key)"
                @update:model-value="settingsStore.set(type.key, $event)"
              />
            </UFormField>
          </div>

          <UFormField
            label="Test"
            description="Send one desktop notification now, whatever the settings above say."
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

      <!-- Phone (ntfy): WS34-4 moves the push relay here from Familiar. -->
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { sendTestNotification } from '@renderer/utils/testNotification'
import type { SettingsSchema } from '@shared/settings/schema'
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

type OsTypeKey =
  | 'notifications.os.attention'
  | 'notifications.os.turnComplete'
  | 'notifications.os.turnError'
  | 'notifications.os.familiar'
  | 'notifications.os.wellbeing'

const TYPE_FIELDS: { key: OsTypeKey; description: string }[] = [
  {
    key: 'notifications.os.attention',
    description:
      'A permission prompt or a question from an agent waits on you, or Familiar needs an approval or parked a run.'
  },
  { key: 'notifications.os.turnComplete', description: 'A chat turn finished.' },
  { key: 'notifications.os.turnError', description: 'A chat turn ended in an agent error.' },
  {
    key: 'notifications.os.familiar',
    description:
      "Familiar's other notices, such as the brief being ready. The tray badge counts them either way."
  },
  {
    key: 'notifications.os.wellbeing',
    description: 'Wellbeing reminders and dynamic timers.'
  }
]

const DESKTOP_KEYS = [
  'notifications.os.enabled',
  'notifications.os.when',
  ...TYPE_FIELDS.map((t) => t.key)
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
</script>
