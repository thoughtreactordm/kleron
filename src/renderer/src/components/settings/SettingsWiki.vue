<template>
  <SettingsSection section="wiki">
    <UCard>
      <div class="space-y-4">
        <UFormField
          v-show="vis('wiki.enabled')"
          :label="label('wiki.enabled')"
          description="Enable the .kleron/wiki/ vault and its kleron_wiki_* agent tools (read, search, create, and update docs). Turn off to hide the vault and remove the agent tools."
        >
          <template #hint>
            <SettingTierBadge setting-key="wiki.enabled" />
          </template>
          <USwitch v-model="wikiEnabled" />
        </UFormField>
        <UFormField
          v-show="vis('wiki.autoCreateVault')"
          :label="label('wiki.autoCreateVault')"
          description="Create .kleron/wiki/ automatically when you open a project that doesn't have one yet. Off → the vault is created on the first doc write."
        >
          <USwitch
            v-model="wikiAutoCreateVault"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.kickoffLinkExpansionLimit')"
          :label="label('wiki.kickoffLinkExpansionLimit')"
          description="Maximum characters to inline from each wiki doc when a card is kicked off. Resolved [[wikilinks]] in card bodies are expanded up to this limit, with a 32k total cap across all links."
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
          description="Which view a wiki doc opens in by default — Read (polished reader) or Edit (in-panel editor). Switchable live from the wiki toolbar."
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
          description="Show the table-of-contents rail alongside the wiki read view. Also toggleable live from the wiki toolbar."
        >
          <USwitch
            v-model="wikiShowToc"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showMeta')"
          :label="label('wiki.showMeta')"
          description="Show the frontmatter metadata rail (key/value properties) alongside the wiki read view. Also toggleable live from the wiki toolbar."
        >
          <USwitch
            v-model="wikiShowMeta"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('wiki.showBacklinks')"
          :label="label('wiki.showBacklinks')"
          description="Show the backlinks footer (docs and cards that link here) in the wiki read view."
        >
          <USwitch
            v-model="wikiShowBacklinks"
            :disabled="!wikiEnabled"
          />
        </UFormField>
        <UFormField
          v-show="vis('archive.wiki')"
          :label="label('archive.wiki')"
          description="Soft-delete wiki docs into a .kleron/wiki/.arch/ folder instead of removing them permanently — a passive filesystem safety net with no restore UI. Off → deletes are permanent."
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
import { computed } from 'vue'
import type { WikiMode } from '@renderer/types/wiki'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const WIKI_MODE_ITEMS = [
  { label: 'Read', value: 'read' },
  { label: 'Edit', value: 'edit' }
]

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const wikiEnabled = computed({
  get: () => settingsStore.get('wiki.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.enabled', v)
})

const wikiAutoCreateVault = computed({
  get: () => settingsStore.get('wiki.autoCreateVault') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.autoCreateVault', v)
})

const wikiKickoffLinkExpansionLimit = computed({
  get: () => settingsStore.get('wiki.kickoffLinkExpansionLimit') as number,
  set: (v: number) => settingsStore.set('wiki.kickoffLinkExpansionLimit', v)
})

const wikiDefaultMode = computed({
  get: () => settingsStore.get('wiki.defaultMode') as WikiMode,
  set: (v: WikiMode) => settingsStore.set('wiki.defaultMode', v)
})

const wikiShowToc = computed({
  get: () => settingsStore.get('wiki.showToc') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.showToc', v)
})

const wikiShowMeta = computed({
  get: () => settingsStore.get('wiki.showMeta') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.showMeta', v)
})

const wikiShowBacklinks = computed({
  get: () => settingsStore.get('wiki.showBacklinks') as boolean,
  set: (v: boolean) => settingsStore.set('wiki.showBacklinks', v)
})

const archiveWiki = computed({
  get: () => settingsStore.get('archive.wiki') as boolean,
  set: (v: boolean) => settingsStore.set('archive.wiki', v)
})
</script>
