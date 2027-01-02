<template>
  <SettingsSection section="wiki">
    <UCard>
      <div class="space-y-4">
        <SettingsField
          v-show="vis('wiki.enabled')"
          setting-key="wiki.enabled"
        >
          <USwitch v-model="wikiEnabled" />
        </SettingsField>
        <SettingsField
          v-show="vis('wiki.autoCreateVault')"
          setting-key="wiki.autoCreateVault"
        >
          <USwitch
            v-model="wikiAutoCreateVault"
            :disabled="!wikiEnabled"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('wiki.kickoffLinkExpansionLimit')"
          setting-key="wiki.kickoffLinkExpansionLimit"
        >
          <SettingControl
            setting-key="wiki.kickoffLinkExpansionLimit"
            :disabled="!wikiEnabled"
            width-class="w-32"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('wiki.defaultMode')"
          setting-key="wiki.defaultMode"
        >
          <SettingControl
            setting-key="wiki.defaultMode"
            :items="WIKI_MODE_ITEMS"
            :disabled="!wikiEnabled"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('wiki.showToc')"
          setting-key="wiki.showToc"
        >
          <USwitch
            v-model="wikiShowToc"
            :disabled="!wikiEnabled"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('wiki.showMeta')"
          setting-key="wiki.showMeta"
        >
          <USwitch
            v-model="wikiShowMeta"
            :disabled="!wikiEnabled"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('wiki.showBacklinks')"
          setting-key="wiki.showBacklinks"
        >
          <USwitch
            v-model="wikiShowBacklinks"
            :disabled="!wikiEnabled"
          />
        </SettingsField>
        <SettingsField
          v-show="vis('archive.wiki')"
          setting-key="archive.wiki"
        >
          <USwitch
            v-model="archiveWiki"
            :disabled="!wikiEnabled"
          />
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

const WIKI_MODE_ITEMS = [
  { label: 'Read', value: 'read' },
  { label: 'Edit', value: 'edit' }
]

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis } = useSettingsFields(props)

const wikiEnabled = settingModel('wiki.enabled')
const wikiAutoCreateVault = settingModel('wiki.autoCreateVault')
const wikiShowToc = settingModel('wiki.showToc')
const wikiShowMeta = settingModel('wiki.showMeta')
const wikiShowBacklinks = settingModel('wiki.showBacklinks')
const archiveWiki = settingModel('archive.wiki')
</script>
