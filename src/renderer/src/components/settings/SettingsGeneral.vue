<template>
  <SettingsSection
    label="General"
    description="App-wide preferences and defaults."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('general.skipDeleteConfirm')"
        label="Skip delete confirmation"
        description="When enabled, files are deleted immediately without a confirmation dialog."
      >
        <USwitch v-model="skipDeleteConfirm" />
      </UFormField>

      <UFormField
        v-show="vis('general.confirmBeforeCheckout')"
        label="Confirm before checkout"
        description="Show a warning before switching branches when the working directory has uncommitted changes."
      >
        <USwitch v-model="confirmBeforeCheckout" />
      </UFormField>

      <UFormField
        v-show="vis('general.minimalTopMenu')"
        label="Minimal top menu"
        description="Always collapse the File / Edit / View menus into a single hamburger dropdown, regardless of window width."
      >
        <USwitch v-model="minimalTopMenu" />
      </UFormField>

      <UFormField
        v-show="vis('workspace.restoreLast')"
        label="Restore last workspace"
        description="Reopen the last workspace — its folders and PM root — when Kleron launches."
      >
        <USwitch v-model="restoreLastWorkspace" />
      </UFormField>

      <UFormField
        v-show="vis('onboarding.completed')"
        label="Setup wizard"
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
        v-show="vis('dependencies.gatingEnabled')"
        label="Respect installed dependencies"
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
          label="Diagnostic logging"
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
          label="Mirror console output to the log"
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
import { useCapabilitiesStore } from '@renderer/stores/capabilities'
import { useOnboardingStore } from '@renderer/stores/onboarding'
import { useSettingsNavigationStore } from '@renderer/stores/settingsNavigation'
import type { SettingsSchema } from '@shared/settings/schema'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const diagnosticsGroupVisible = computed(() =>
  ['diagnostics.mode', 'diagnostics.consoleTee'].some(vis)
)

const DIAGNOSTICS_MODE_ITEMS = [
  { label: 'Auto — on in dev, off in packaged builds', value: 'auto' },
  { label: 'On', value: 'on' },
  { label: 'Off', value: 'off' }
]

const settingsStore = useSettingsStore()
const capStore = useCapabilitiesStore()
const onboarding = useOnboardingStore()
const settingsNavigation = useSettingsNavigationStore()

function rerunOnboarding(): void {
  // Close settings so the wizard isn't stacked behind the slideover.
  settingsNavigation.close()
  onboarding.open()
}

const gatingEnabled = computed({
  get: () => settingsStore.get('dependencies.gatingEnabled'),
  set: (v: boolean) => settingsStore.set('dependencies.gatingEnabled', v)
})

const skipDeleteConfirm = computed({
  get: () => settingsStore.get('general.skipDeleteConfirm'),
  set: (v: boolean) => settingsStore.set('general.skipDeleteConfirm', v)
})

const confirmBeforeCheckout = computed({
  get: () => settingsStore.get('general.confirmBeforeCheckout'),
  set: (v: boolean) => settingsStore.set('general.confirmBeforeCheckout', v)
})

const minimalTopMenu = computed({
  get: () => settingsStore.get('general.minimalTopMenu'),
  set: (v: boolean) => settingsStore.set('general.minimalTopMenu', v)
})

const restoreLastWorkspace = computed({
  get: () => settingsStore.get('workspace.restoreLast'),
  set: (v: boolean) => settingsStore.set('workspace.restoreLast', v)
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
