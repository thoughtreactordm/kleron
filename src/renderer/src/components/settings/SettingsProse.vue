<template>
  <SettingsSection section="prose">
    <UCard>
      <div class="space-y-4">
        <UFormField
          v-show="vis('prose.openIn')"
          :label="label('prose.openIn')"
          description="Where markdown files open from the Explorer, chat and the palette. Files under a pinned folder always open in Prose, and wiki docs always open in the Wiki."
        >
          <template #hint>
            <SettingTierBadge setting-key="prose.openIn" />
          </template>
          <USelect
            v-model="openIn"
            :items="OPEN_IN_ITEMS"
            value-key="value"
            class="w-48"
          />
        </UFormField>
        <UFormField
          v-show="vis('prose.autosave')"
          :label="label('prose.autosave')"
          description="Save docs automatically after a pause in typing, when focus leaves the panel and on tab switch. Agent edits to an open doc still load live either way; edits on both sides raise a conflict prompt."
        >
          <template #hint>
            <SettingTierBadge setting-key="prose.autosave" />
          </template>
          <USwitch v-model="autosave" />
        </UFormField>
        <UFormField
          v-if="autosave"
          v-show="vis('prose.autosaveDelayMs')"
          :label="label('prose.autosaveDelayMs')"
          description="Idle time in milliseconds before a doc saves (250–10000)."
        >
          <UInput
            v-model.number="autosaveDelay"
            type="number"
            :min="250"
            :max="10000"
            :step="250"
            class="w-32"
          />
        </UFormField>
        <UFormField
          v-show="vis('prose.rails.navigator')"
          :label="label('prose.rails.navigator')"
          description="Show the navigator rail on the left of the Prose panel: pinned folders, recent docs and loose tabs. Collapse it live by dragging the divider."
        >
          <template #hint>
            <SettingTierBadge setting-key="prose.rails.navigator" />
          </template>
          <USwitch v-model="navigatorRail" />
        </UFormField>
        <UFormField
          v-if="navigatorRail"
          v-show="vis('prose.navigator.showAssets')"
          :label="label('prose.navigator.showAssets')"
          description="List the assets/ folders that hold images pasted or dropped into docs. Hidden by default so the tree shows only your writing."
        >
          <USwitch v-model="showAssets" />
        </UFormField>
        <UFormField
          v-show="vis('prose.rails.toc')"
          :label="label('prose.rails.toc')"
          description="Show the table-of-contents rail on the right of the Prose panel, listing the open doc's headings."
        >
          <template #hint>
            <SettingTierBadge setting-key="prose.rails.toc" />
          </template>
          <USwitch v-model="tocRail" />
        </UFormField>
        <UFormField
          v-show="vis('prose.ai.enabled')"
          :label="label('prose.ai.enabled')"
          description="Offer Rewrite, Expand, Summarize and Continue writing from the selection bubble, the / menu and the right-click menu. Each runs as a delegate job routed as writing work, so it uses your default delegate or smart-routing ladder. The answer shows as a suggestion to accept or reject."
        >
          <template #hint>
            <SettingTierBadge setting-key="prose.ai.enabled" />
          </template>
          <USwitch v-model="aiActions" />
        </UFormField>
      </div>
    </UCard>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingTierBadge from './SettingTierBadge.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()

const OPEN_IN_ITEMS = [
  { label: 'Prose', value: 'prose', icon: 'i-lucide-feather' },
  { label: 'Editor', value: 'editor', icon: 'i-lucide-code' }
]

const openIn = computed({
  get: () => settingsStore.get('prose.openIn') as 'prose' | 'editor',
  set: (v: 'prose' | 'editor') => settingsStore.set('prose.openIn', v)
})

const autosave = computed({
  get: () => settingsStore.get('prose.autosave') as boolean,
  set: (v: boolean) => settingsStore.set('prose.autosave', v)
})

const autosaveDelay = computed({
  get: () => settingsStore.get('prose.autosaveDelayMs') as number,
  set: (v: number) => settingsStore.set('prose.autosaveDelayMs', v)
})

const navigatorRail = computed({
  get: () => settingsStore.get('prose.rails.navigator') as boolean,
  set: (v: boolean) => settingsStore.set('prose.rails.navigator', v)
})

const showAssets = computed({
  get: () => settingsStore.get('prose.navigator.showAssets') as boolean,
  set: (v: boolean) => settingsStore.set('prose.navigator.showAssets', v)
})

const aiActions = computed({
  get: () => settingsStore.get('prose.ai.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('prose.ai.enabled', v)
})

const tocRail = computed({
  get: () => settingsStore.get('prose.rails.toc') as boolean,
  set: (v: boolean) => settingsStore.set('prose.rails.toc', v)
})
</script>
