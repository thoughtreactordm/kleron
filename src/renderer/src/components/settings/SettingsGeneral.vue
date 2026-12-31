<template>
  <SettingsSection section="general">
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
          icon="i-tabler-bolt"
          label="Re-run setup"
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
          icon="i-tabler-map"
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
            icon="i-tabler-refresh"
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
          <SettingControl
            setting-key="diagnostics.mode"
            :items="DIAGNOSTICS_MODE_ITEMS"
            width-class="w-64"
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
              icon="i-tabler-folder-open"
              label="Browse"
              @click="pickLocalKleronRepo"
            />
            <UButton
              v-if="bugReportLocalRepoPath"
              size="xs"
              variant="ghost"
              color="neutral"
              icon="i-tabler-x"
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
import { useAppStore } from '@renderer/stores/app'
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import SettingsSection from './SettingsSection.vue'
import SettingControl from './SettingControl.vue'
import GeneralAppSettings from './GeneralAppSettings.vue'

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

const appStore = useAppStore()
const capStore = useCapabilitiesStore()
const onboarding = useOnboardingStore()
const settingsNavigation = useSettingsNavigationStore()

function rerunOnboarding(): void {
  // Close settings so the Hub's inline setup surface isn't covered by the slideover.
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
const diagnosticsConsoleTee = settingModel('diagnostics.consoleTee')
const bugReportShowToastAction = settingModel('bugReport.showToastAction')
const bugReportRepo = settingModel('bugReport.repo')
const bugReportLocalRepoPath = settingModel('bugReport.localRepoPath')
</script>
