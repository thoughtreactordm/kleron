<template>
  <section
    v-show="anyVis('familiar.closeToTray', 'familiar.startAtLogin', 'familiar.keepAwake')"
    class="mt-8"
  >
    <p class="type-section-label text-muted mb-4">App</p>
    <div class="space-y-6">
      <SettingsField
        v-show="vis('familiar.closeToTray')"
        :id="settingRowId('familiar.closeToTray')"
        setting-key="familiar.closeToTray"
      >
        <USwitch v-model="closeToTray" />
      </SettingsField>

      <SettingsField
        v-show="vis('familiar.startAtLogin')"
        :id="settingRowId('familiar.startAtLogin')"
        setting-key="familiar.startAtLogin"
      >
        <div class="space-y-2">
          <USwitch v-model="startAtLogin" />
          <SettingsBanner
            :show="Boolean(startAtLogin && loginItem?.error)"
            tone="warning"
            placement="inline"
            title="Start at login isn't set"
            :description="loginItem?.error ?? undefined"
          />
          <SettingsBanner
            :show="Boolean(startAtLogin && !loginItem?.error && loginItem?.hint)"
            tone="info"
            placement="inline"
            title="Session may skip XDG autostart"
            :actions="[{ label: 'Copy line', icon: 'i-tabler-copy', onClick: copyHint }]"
          >
            <template #description>
              Autostart was registered, but this compositor session may ignore XDG entries (for
              example Hyprland or Sway without uwsm). Start through uwsm or add:
              <code class="mt-1 block font-mono break-all">{{ loginItem?.hint }}</code>
            </template>
          </SettingsBanner>
        </div>
      </SettingsField>

      <SettingsField
        v-show="vis('familiar.keepAwake')"
        :id="settingRowId('familiar.keepAwake')"
        setting-key="familiar.keepAwake"
      >
        <USwitch v-model="keepAwake" />
      </SettingsField>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { FamiliarLoginItem } from '@shared/familiar/squad'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useSettingsStore } from '@renderer/stores/settings'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import SettingsBanner from './SettingsBanner.vue'
import SettingsField from './SettingsField.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis } = useSettingsFields(props)
const settingsStore = useSettingsStore()

const closeToTray = settingModel('familiar.closeToTray')
const keepAwake = settingModel('familiar.keepAwake')

const loginItem = ref<FamiliarLoginItem | null>(null)

const startAtLogin = computed({
  get: () => settingsStore.get('familiar.startAtLogin') as boolean,
  set: (on: boolean) => {
    void settingsStore.set('familiar.startAtLogin', on).then((saved) => {
      if (saved) void refreshLoginItem()
    })
  }
})

async function refreshLoginItem(): Promise<void> {
  try {
    loginItem.value = await window.api.familiarLoginItem()
  } catch (error) {
    notifyError({
      title: "Couldn't read Kleron's login item",
      error,
      description: 'The main process did not answer. Reopen Settings to try again.'
    })
  }
}

async function copyHint(): Promise<void> {
  const line = loginItem.value?.hint
  if (line && !(await copyToClipboard(line))) {
    notifyError({
      title: "Couldn't copy the line",
      description: 'The clipboard refused the write. Select the line and copy it by hand.'
    })
  }
}

// Switching Familiars on or off may update the OS login item registration.
watch(
  () => settingsStore.get('familiar.enabled'),
  () => void refreshLoginItem()
)

onMounted(() => void refreshLoginItem())
</script>
