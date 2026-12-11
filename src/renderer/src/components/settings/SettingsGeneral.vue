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
        :description="desc('startup.reopenLastProject')"
      >
        <USwitch v-model="reopenLastProject" />
      </UFormField>

      <UFormField
        v-show="vis('workspaces.enabled')"
        :label="label('workspaces.enabled')"
        :description="desc('workspaces.enabled')"
      >
        <template #hint>
          <SettingTierBadge setting-key="workspaces.enabled" />
        </template>
        <USwitch v-model="workspacesEnabled" />
      </UFormField>

      <UFormField
        v-show="vis('general.minimalTopMenu')"
        :label="label('general.minimalTopMenu')"
        :description="desc('general.minimalTopMenu')"
      >
        <USwitch v-model="minimalTopMenu" />
      </UFormField>

      <UFormField
        v-show="vis('onboarding.completed')"
        :label="label('onboarding.completed')"
        :description="desc('onboarding.completed')"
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
        :description="desc('onboarding.tourShown')"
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
        :description="desc('dependencies.gatingEnabled')"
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

    <GeneralAppSettings :filter="filter" />

    <div
      v-show="diagnosticsGroupVisible"
      class="mt-8"
    >
      <p class="type-section-label text-muted mb-4">Diagnostics</p>
      <div class="space-y-6">
        <UFormField
          v-show="vis('diagnostics.mode')"
          :label="label('diagnostics.mode')"
          :description="desc('diagnostics.mode')"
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
          :description="desc('diagnostics.consoleTee')"
        >
          <USwitch v-model="diagnosticsConsoleTee" />
        </UFormField>

        <UFormField
          v-show="vis('bugReport.showToastAction')"
          :label="label('bugReport.showToastAction')"
          :description="desc('bugReport.showToastAction')"
        >
          <USwitch v-model="bugReportShowToastAction" />
        </UFormField>

        <UFormField
          v-show="vis('bugReport.repo')"
          :label="label('bugReport.repo')"
          :description="desc('bugReport.repo')"
        >
          <UInput
            v-model="bugReportRepo"
            placeholder="owner/repo"
            class="w-64"
          />
        </UFormField>

        <UFormField
          v-show="vis('bugReport.localRepoPath')"
          :label="label('bugReport.localRepoPath')"
          :description="desc('bugReport.localRepoPath')"
        >
          <template #hint>
            <SettingTierBadge setting-key="bugReport.localRepoPath" />
          </template>
          <div class="flex flex-wrap items-center gap-2">
            <UInput
              v-model="bugReportLocalRepoPath"
              placeholder="/path/to/local/kleron"
              class="w-80"
            />
            <UButton
              size="xs"
              variant="subtle"
              color="neutral"
              icon="i-lucide-folder-open"
              label="Browse"
              @click="pickLocalKleronRepo"
            />
            <UButton
              v-if="bugReportLocalRepoPath"
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-lucide-x"
              aria-label="Clear local Kleron repository path"
              @click="bugReportLocalRepoPath = ''"
            />
          </div>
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
import type { ExperienceMode } from '@shared/settings/schema'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { useModeSwitch } from '@renderer/composables/useModeSwitch'
import { CUSTOMIZED_QUERY } from '@renderer/composables/useSettingsSearch'
import { notifyError } from '@renderer/utils/notifyError'
import SettingsSection from './SettingsSection.vue'
import ExperienceModePicker from './ExperienceModePicker.vue'
import GeneralAppSettings from './GeneralAppSettings.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

const diagnosticsGroupVisible = computed(() =>
  [
    'diagnostics.mode',
    'diagnostics.consoleTee',
    'bugReport.showToastAction',
    'bugReport.repo',
    'bugReport.localRepoPath'
  ].some(vis)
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

async function pickLocalKleronRepo(): Promise<void> {
  try {
    const picked = await window.api.openFolder({
      title: 'Select local Kleron repository',
      ...(bugReportLocalRepoPath.value ? { defaultPath: bugReportLocalRepoPath.value } : {})
    })
    if (picked) bugReportLocalRepoPath.value = picked
  } catch (error) {
    notifyError({
      title: "Couldn't select local Kleron repository",
      error,
      reportable: false
    })
  }
}

const gatingEnabled = settingModel('dependencies.gatingEnabled')
const reopenLastProject = settingModel('startup.reopenLastProject')
const workspacesEnabled = settingModel('workspaces.enabled')
const minimalTopMenu = settingModel('general.minimalTopMenu')
const diagnosticsMode = settingModel('diagnostics.mode')
const diagnosticsConsoleTee = settingModel('diagnostics.consoleTee')
const bugReportShowToastAction = settingModel('bugReport.showToastAction')
const bugReportRepo = settingModel('bugReport.repo')
const bugReportLocalRepoPath = settingModel('bugReport.localRepoPath')
</script>
