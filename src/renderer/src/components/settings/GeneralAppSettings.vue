<template>
  <section
    v-show="anyVis('familiar.closeToTray', 'familiar.startAtLogin', 'familiar.keepAwake')"
    class="mt-8"
  >
    <p class="type-section-label text-muted mb-4">App</p>
    <div class="space-y-6">
      <UFormField
        v-show="vis('familiar.closeToTray')"
        :id="settingRowId('familiar.closeToTray')"
        :label="label('familiar.closeToTray')"
        :description="desc('familiar.closeToTray')"
      >
        <USwitch v-model="closeToTray" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.startAtLogin')"
        :id="settingRowId('familiar.startAtLogin')"
        :label="label('familiar.startAtLogin')"
        :description="desc('familiar.startAtLogin')"
      >
        <div class="space-y-3">
          <USwitch v-model="startAtLogin" />
          <UAlert
            v-if="startAtLogin && loginItem?.error"
            color="warning"
            variant="subtle"
            icon="i-tabler-alert-triangle"
            title="Kleron isn't set to start at login"
            :description="loginItem.error"
          />
          <UAlert
            v-else-if="startAtLogin && loginItem?.hint"
            color="neutral"
            variant="subtle"
            icon="i-tabler-info-circle"
            title="Your session may skip XDG autostart"
            :actions="[{ label: 'Copy line', icon: 'i-tabler-copy', onClick: copyHint }]"
          >
            <template #description>
              Kleron added an autostart entry, but this session doesn't look like it runs them.
              Hyprland or Sway started without uwsm don't. Start them through uwsm, or add this line
              to your compositor config:
              <code class="mt-1 block font-mono break-all">{{ loginItem.hint }}</code>
            </template>
          </UAlert>
        </div>
      </UFormField>

      <UFormField
        v-show="vis('familiar.keepAwake')"
        :id="settingRowId('familiar.keepAwake')"
        :label="label('familiar.keepAwake')"
        :description="desc('familiar.keepAwake')"
      >
        <USwitch v-model="keepAwake" />
      </UFormField>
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

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)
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
