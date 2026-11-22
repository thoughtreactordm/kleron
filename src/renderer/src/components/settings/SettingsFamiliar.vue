<template>
  <SettingsSection section="familiar">
    <div class="space-y-6">
      <UFormField
        v-show="vis('familiar.enabled')"
        :label="label('familiar.enabled')"
        description="Run the squad: Familiars that each own a domain, work its Agent To Do cards and schedules in their own worktrees, and ask before anything outward. Turning it off stops their jobs and keeps your picks."
      >
        <template #hint>
          <SettingTierBadge setting-key="familiar.enabled" />
        </template>
        <div class="flex flex-wrap items-center gap-3">
          <USwitch v-model="familiarEnabled" />
          <UButton
            label="Squad"
            icon="i-lucide-paw-print"
            color="neutral"
            variant="link"
            size="sm"
            class="p-0"
            @click="settingsNavigation.requestSection('squad')"
          />
        </div>
      </UFormField>

      <p class="text-sm text-muted">
        Desktop and phone notifications for the squad are set in
        <UButton
          label="Notifications"
          variant="link"
          size="sm"
          class="p-0"
          @click="settingsNavigation.requestSection('notifications')"
        />.
      </p>

      <UFormField
        v-show="vis('familiar.closeToTray')"
        :label="label('familiar.closeToTray')"
        description="Closing the window hides it to the tray (the menu bar on macOS), so the squad keeps working. Quit from the tray menu. Off: closing the window quits, as it does with Familiars off."
      >
        <USwitch v-model="closeToTray" />
      </UFormField>

      <UFormField
        v-show="vis('familiar.startAtLogin')"
        :label="label('familiar.startAtLogin')"
        description="Start Kleron hidden when you log in, so the squad runs without you opening it. Turning Familiars off removes the login item."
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

      <UFormField
        v-show="vis('familiar.githubToken')"
        :label="label('familiar.githubToken')"
        description="Used by the squad's own GitHub checks when `gh auth token` has none. It's never given to an agent: pushes and PRs use your own git and gh sign-in. Never shown back after save."
      >
        <SecretInput secret-key="familiar.githubToken" />
      </UFormField>
    </div>

    <SquadActivateModal v-model:open="activateOpen" />
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { copyToClipboard } from '@renderer/utils/clipboard'
import { notifyError } from '@renderer/utils/notifyError'
import type { FamiliarLoginItem } from '@shared/familiar/types'
import type { SettingsSchema } from '@shared/settings/schema'
import SquadActivateModal from '../hub/SquadActivateModal.vue'
import SecretInput from './SecretInput.vue'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const settingsNavigation = useSettingsNavigationStore()

function save<K extends keyof SettingsSchema>(key: K, value: SettingsSchema[K]): Promise<void> {
  return settingsStore.set(key, value).catch((error) => {
    notifyError({ title: `Couldn't save ${label(key)}`, error })
    throw error
  })
}

// ── The squad's master switch: on goes through Meet your squad (U10, U12) ──

const activateOpen = ref(false)

const familiarEnabled = computed({
  get: () => settingsStore.get('familiar.enabled') as boolean,
  set: (on: boolean) => {
    if (on) {
      activateOpen.value = true
      return
    }
    save('familiar.enabled', false).catch(() => {})
  }
})

const closeToTray = computed({
  get: () => settingsStore.get('familiar.closeToTray') as boolean,
  set: (on: boolean) => {
    save('familiar.closeToTray', on).catch(() => {})
  }
})

// ── Start at login (D10) ─────────────────────────────────────────────────────

const loginItem = ref<FamiliarLoginItem | null>(null)

const startAtLogin = computed({
  get: () => settingsStore.get('familiar.startAtLogin') as boolean,
  set: (on: boolean) => {
    save('familiar.startAtLogin', on)
      .then(refreshLoginItem)
      .catch(() => {})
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
