<template>
  <SettingsSection section="wiki">
    <UCard>
      <div class="space-y-4">
        <UFormField
          v-show="vis('wiki.enabled')"
          :label="label('wiki.enabled')"
          :description="desc('wiki.enabled')"
        >
          <template #hint>
            <SettingTierBadge setting-key="wiki.enabled" />
          </template>
          <USwitch v-model="wikiEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('wiki.autoCreateVault')"
          :label="label('wiki.autoCreateVault')"
          :description="desc('wiki.autoCreateVault')"
        >
          <USwitch
            v-model="wikiAutoCreateVault"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.kickoffLinkExpansionLimit')"
          :label="label('wiki.kickoffLinkExpansionLimit')"
          :description="desc('wiki.kickoffLinkExpansionLimit')"
        >
          <UInput
            v-model.number="wikiKickoffLinkExpansionLimit"
            type="number"
            :min="512"
            :max="65536"
            :step="512"
            :disabled="!wikiEnabled"
            class="w-32"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.defaultMode')"
          :label="label('wiki.defaultMode')"
          :description="desc('wiki.defaultMode')"
        >
          <USelect
            v-model="wikiDefaultMode"
            :items="WIKI_MODE_ITEMS"
            value-key="value"
            :disabled="!wikiEnabled"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showToc')"
          :label="label('wiki.showToc')"
          :description="desc('wiki.showToc')"
        >
          <USwitch
            v-model="wikiShowToc"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showMeta')"
          :label="label('wiki.showMeta')"
          :description="desc('wiki.showMeta')"
        >
          <USwitch
            v-model="wikiShowMeta"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showBacklinks')"
          :label="label('wiki.showBacklinks')"
          :description="desc('wiki.showBacklinks')"
        >
          <USwitch
            v-model="wikiShowBacklinks"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('archive.wiki')"
          :label="label('archive.wiki')"
          :description="desc('archive.wiki')"
        >
          <USwitch
            v-model="archiveWiki"
            :disabled="!wikiEnabled"
          />
        </UFormField>
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { useSettingsFields, settingModel } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const WIKI_MODE_ITEMS = [
  { label: 'Read', value: 'read' },
  { label: 'Edit', value: 'edit' }
]

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label, desc } = useSettingsFields(props)

const wikiEnabled = settingModel('wiki.enabled')
const wikiAutoCreateVault = settingModel('wiki.autoCreateVault')
const wikiKickoffLinkExpansionLimit = settingModel('wiki.kickoffLinkExpansionLimit')
const wikiDefaultMode = settingModel('wiki.defaultMode')
const wikiShowToc = settingModel('wiki.showToc')
const wikiShowMeta = settingModel('wiki.showMeta')
const wikiShowBacklinks = settingModel('wiki.showBacklinks')
const archiveWiki = settingModel('archive.wiki')
</script>
