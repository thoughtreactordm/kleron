<template>
  <!-- The Squad tab's App group (spec-settings-squad SQ1, SQ2): how Kleron keeps the squad
       running while you're away, moved over from the old Familiar tab. -->
  <section
    v-show="anyVis('familiar.closeToTray', 'familiar.startAtLogin')"
    class="space-y-2"
  >
    <p class="type-section-label mb-4">App</p>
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
          icon="i-lucide-triangle-alert"
          title="Kleron isn't set to start at login"
          :description="loginItem.error"
        />
        <UAlert
          v-else-if="startAtLogin && loginItem?.hint"
          color="neutral"
          variant="subtle"
          icon="i-lucide-info"
          title="Your session may skip XDG autostart"
          :actions="[{ label: 'Copy line', icon: 'i-lucide-copy', onClick: copyHint }]"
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
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { FamiliarLoginItem } from '@shared/familiar/types'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import { useSettingsStore } from '@renderer/stores/settings'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)
const settingsStore = useSettingsStore()

const closeToTray = computed({
  get: () => settingsStore.get('familiar.closeToTray') as boolean,
  set: (on: boolean) => {
    // The store reports a failed write itself.
    void settingsStore.set('familiar.closeToTray', on)
  }
})

// ── Start at login (D10) ─────────────────────────────────────────────────────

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

// Switching the squad on or off adds or removes the login item.
watch(
  () => settingsStore.get('familiar.enabled'),
  () => void refreshLoginItem()
)

onMounted(() => void refreshLoginItem())
</script>
