<template>
  <SettingsSection section="prose">
    <UCard>
      <div class="space-y-4">
        <SettingsField
          v-show="vis('prose.openIn')"
          setting-key="prose.openIn"
        >
          <SettingControl
            setting-key="prose.openIn"
            :items="OPEN_IN_ITEMS"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('prose.autosave')"
          setting-key="prose.autosave"
        >
          <USwitch v-model="autosave" />
        </SettingsField>
        <SettingsField
          v-if="autosave"
          v-show="vis('prose.autosaveDelayMs')"
          setting-key="prose.autosaveDelayMs"
        >
          <SettingControl setting-key="prose.autosaveDelayMs" />
        </SettingsField>
        <SettingsField
          v-show="vis('prose.rails.navigator')"
          setting-key="prose.rails.navigator"
        >
          <USwitch v-model="navigatorRail" />
        </SettingsField>
        <SettingsField
          v-if="navigatorRail"
          v-show="vis('prose.navigator.showAssets')"
          setting-key="prose.navigator.showAssets"
        >
          <USwitch v-model="showAssets" />
        </SettingsField>
        <SettingsField
          v-show="vis('prose.rails.toc')"
          setting-key="prose.rails.toc"
        >
          <USwitch v-model="tocRail" />
        </SettingsField>
        <SettingsField
          v-show="vis('prose.ai.enabled')"
          setting-key="prose.ai.enabled"
        >
          <USwitch v-model="aiActions" />
        </SettingsField>
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingsField from './SettingsField.vue'
import SettingControl from './SettingControl.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis } = useSettingsFields(props)

const OPEN_IN_ITEMS = [
  { label: 'Prose', value: 'prose', icon: 'i-tabler-feather' },
  { label: 'Editor', value: 'editor', icon: 'i-tabler-code' }
]

const autosave = settingModel('prose.autosave')
const navigatorRail = settingModel('prose.rails.navigator')
const showAssets = settingModel('prose.navigator.showAssets')
const aiActions = settingModel('prose.ai.enabled')
const tocRail = settingModel('prose.rails.toc')
</script>
