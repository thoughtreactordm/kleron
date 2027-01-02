<template>
  <SettingsSection section="artifacts">
    <div class="space-y-6">
      <SettingsField
        v-show="vis('artifacts.enabled')"
        setting-key="artifacts.enabled"
      >
        <USwitch v-model="artifactsEnabled" />
      </SettingsField>

      <SettingsField
        v-show="vis('artifacts.networkAllowlist')"
        setting-key="artifacts.networkAllowlist"
      >
        <UInputTags
          v-model="artifactNetworkAllowlist"
          placeholder="cdn.example.com"
          icon="i-tabler-world"
          add-on-blur
          class="w-full"
        />
      </SettingsField>

      <SettingsField
        v-show="vis('artifacts.refineExecutor')"
        setting-key="artifacts.refineExecutor"
      >
        <USelect
          v-model="artifactRefineExecutor"
          :items="refineExecutorItems"
          value-key="value"
          class="w-64"
        />
      </SettingsField>

      <SettingsField
        v-show="vis('artifacts.refineAgent')"
        setting-key="artifacts.refineAgent"
      >
        <div class="flex items-center gap-1">
          <AgentSelector
            :selected-id="artifactRefineAgent || null"
            variant="outline"
            @select="artifactRefineAgent = $event"
          />
          <UButton
            v-if="artifactRefineAgent"
            icon="i-tabler-x"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Clear the refine model"
            @click="artifactRefineAgent = ''"
          />
        </div>
      </SettingsField>

      <SettingsField
        v-show="vis('artifacts.codexCloudEnvId')"
        setting-key="artifacts.codexCloudEnvId"
      >
        <UInput
          v-model="artifactCodexCloudEnvId"
          placeholder="env_…"
          class="w-72"
        />
      </SettingsField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import { EXECUTOR_IDS, EXECUTOR_OPTIONS, executorOption } from '@shared/executors'
import SettingsSection from './SettingsSection.vue'
import SettingsField from './SettingsField.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const artifactsEnabled = settingModel('artifacts.enabled')
const artifactNetworkAllowlist = settingModel('artifacts.networkAllowlist')

// The shared executor catalog — a refinement is a one-shot run on the
// executor registry.
const refineExecutorItems = EXECUTOR_OPTIONS.map((o) => ({
  label: o.label,
  value: o.id,
  description: o.description
}))

const artifactRefineExecutor = computed({
  get: () =>
    executorOption(settingsStore.get('artifacts.refineExecutor') as string)?.id ??
    EXECUTOR_IDS.LOCAL_AGENT,
  set: (v: string) => settingsStore.set('artifacts.refineExecutor', v)
})

const artifactRefineAgent = settingModel('artifacts.refineAgent')
const artifactCodexCloudEnvId = settingModel('artifacts.codexCloudEnvId')
</script>
