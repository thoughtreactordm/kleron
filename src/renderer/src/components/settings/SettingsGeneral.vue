<template>
  <SettingsSection section="general">
    <div
      v-show="vis('experience.switcher')"
      class="mb-8 space-y-3"
    >
      <p class="type-section-label text-muted">Experience mode</p>
      <ExperienceModePicker
        :model-value="currentMode"
        :current="currentMode"
        @update:model-value="onPickMode"
      />
      <div class="flex items-center gap-2 text-sm text-muted">
        <template v-if="customizedCount > 0">
          <UButton
            variant="link"
            color="primary"
            size="sm"
            class="px-0"
            icon="i-lucide-sliders-horizontal"
            :label="`${customizedCount} ${customizedCount === 1 ? 'setting' : 'settings'} customized`"
            @click="settingsNavigation.requestQuery(CUSTOMIZED_QUERY)"
          />
          <span>— kept when you switch modes.</span>
        </template>
        <span v-else>No settings customized — everything follows your mode.</span>
      </div>
    </div>

    <div class="space-y-6">
      <UFormField
        v-show="vis('startup.reopenLastProject')"
        :label="label('startup.reopenLastProject')"
        description="Reopen the project you had open when Kleron last closed, along with any extra workspace folders it had."
      >
        <USwitch v-model="reopenLastProject" />
      </UFormField>

      <UFormField
        v-show="vis('workspaces.enabled')"
        :label="label('workspaces.enabled')"
        description="Let a workspace span several folders: add and remove folders, switch the active repo, and save or open workspace files. Off keeps one folder per project. A multi-folder workspace already open keeps working until you close it."
      >
        <template #hint>
          <SettingTierBadge setting-key="workspaces.enabled" />
        </template>
        <USwitch v-model="workspacesEnabled" />
      </UFormField>

      <UFormField
        v-show="vis('general.minimalTopMenu')"
        :label="label('general.minimalTopMenu')"
        description="Always collapse the File / Edit / View menus into a single hamburger dropdown, regardless of window width."
      >
        <USwitch v-model="minimalTopMenu" />
      </UFormField>

      <UFormField
        v-show="vis('onboarding.completed')"
        :label="label('onboarding.completed')"
        description="Re-run the first-launch onboarding wizard to reconfigure agents and preferences."
      >
        <UButton
          size="sm"
          variant="subtle"
          color="neutral"
          icon="i-lucide-zap"
          label="Re-run wizard"
          @click="rerunOnboarding"
        />
      </UFormField>

      <UFormField
        v-show="vis('onboarding.tourShown')"
        :label="label('onboarding.tourShown')"
        description="Replay the guided tour of Kleron's panels. Needs an open project, since the tour highlights real panels."
      >
        <UButton
          size="sm"
          variant="subtle"
          color="neutral"
          icon="i-lucide-map"
          label="Replay tour"
          :disabled="!appStore.currentProject"
          @click="replayTour"
        />
      </UFormField>

      <UFormField
        v-show="vis('dependencies.gatingEnabled')"
        :label="label('dependencies.gatingEnabled')"
        description="Show agent and speech options disabled when their CLI or binary isn't detected on this machine. Turn off to force-enable everything (useful if a tool is installed on a nonstandard PATH)."
      >
        <div class="flex items-center gap-3">
          <USwitch v-model="gatingEnabled" />
          <UButton
            size="xs"
            variant="subtle"
            color="neutral"
            icon="i-lucide-refresh-cw"
            :loading="capStore.isDetecting"
            label="Re-detect"
            @click="capStore.refresh()"
          />
        </div>
      </UFormField>
    </div>

    <div
      v-show="diagnosticsGroupVisible"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Diagnostics</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('diagnostics.mode')"
          :label="label('diagnostics.mode')"
          description="Crash capture, console mirroring, and renderer health probes, written to a local log file. Auto is on in dev builds and off in packaged builds. Takes effect the next time Kleron starts."
        >
          <USelect
            v-model="diagnosticsMode"
            :items="DIAGNOSTICS_MODE_ITEMS"
            value-key="value"
            class="w-64"
          />
        </UFormField>

        <UFormField
          v-show="vis('diagnostics.consoleTee')"
          :label="label('diagnostics.consoleTee')"
          description="Copy every console.log/info/warn/error line (main process and renderer) into the diagnostics log file. Off keeps crash capture and other diagnostic records working, just at much lower volume. Only applies while diagnostic logging is enabled; takes effect the next time Kleron starts."
        >
          <USwitch v-model="diagnosticsConsoleTee" />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import type { ExperienceMode, SettingsSchema } from '@shared/settings/schema'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { useModeSwitch } from '@renderer/composables/useModeSwitch'
import { CUSTOMIZED_QUERY } from '@renderer/composables/useSettingsSearch'
import SettingsSection from './SettingsSection.vue'
import ExperienceModePicker from './ExperienceModePicker.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const diagnosticsGroupVisible = computed(() =>
  ['diagnostics.mode', 'diagnostics.consoleTee'].some(vis)
)

const DIAGNOSTICS_MODE_ITEMS = [
  { label: 'Auto — on in dev, off in packaged builds', value: 'auto' },
  { label: 'On', value: 'on' },
  { label: 'Off', value: 'off' }
]

const settingsStore = useSettingsStore()
const appStore = useAppStore()
const capStore = useCapabilitiesStore()
const onboarding = useOnboardingStore()
const settingsNavigation = useSettingsNavigationStore()

const { requestModeSwitch } = useModeSwitch()

// The picker stays on the active mode until a switch is applied from the summary.
const currentMode = computed(() =>
  settingsStore.mode === 'unset' ? undefined : settingsStore.mode
)
const customizedCount = computed(() => settingsStore.customizedKeys.size)

function onPickMode(mode: ExperienceMode | undefined): void {
  if (mode && mode !== currentMode.value) void requestModeSwitch(mode)
}

function rerunOnboarding(): void {
  // Close settings so the wizard isn't stacked behind the slideover.
  settingsNavigation.close()
  onboarding.open()
}

function replayTour(): void {
  settingsNavigation.close()
  onboarding.startTour()
}

const gatingEnabled = computed({
  get: () => settingsStore.get('dependencies.gatingEnabled'),
  set: (v: boolean) => settingsStore.set('dependencies.gatingEnabled', v)
})

const reopenLastProject = computed({
  get: () => settingsStore.get('startup.reopenLastProject'),
  set: (v: boolean) => settingsStore.set('startup.reopenLastProject', v)
})

const workspacesEnabled = computed({
  get: () => settingsStore.get('workspaces.enabled'),
  set: (v: boolean) => settingsStore.set('workspaces.enabled', v)
})

const minimalTopMenu = computed({
  get: () => settingsStore.get('general.minimalTopMenu'),
  set: (v: boolean) => settingsStore.set('general.minimalTopMenu', v)
})

const diagnosticsMode = computed({
  get: () => settingsStore.get('diagnostics.mode'),
  set: (v: string) => settingsStore.set('diagnostics.mode', v as SettingsSchema['diagnostics.mode'])
})

const diagnosticsConsoleTee = computed({
  get: () => settingsStore.get('diagnostics.consoleTee'),
  set: (v: boolean) => settingsStore.set('diagnostics.consoleTee', v)
})
</script>
