<template>
  <SettingsSection section="prose">
    <UCard>
      <div class="space-y-4">
        <UFormField
          v-show="vis('prose.openIn')"
          :label="label('prose.openIn')"
          :description="desc('prose.openIn')"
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
          :description="desc('prose.autosave')"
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
          :description="desc('prose.autosaveDelayMs')"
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
          :description="desc('prose.rails.navigator')"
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
          :description="desc('prose.navigator.showAssets')"
        >
          <USwitch v-model="showAssets" />
        </UFormField>
        <UFormField
          v-show="vis('prose.rails.toc')"
          :label="label('prose.rails.toc')"
          :description="desc('prose.rails.toc')"
        >
          <template #hint>
            <SettingTierBadge setting-key="prose.rails.toc" />
          </template>
          <USwitch v-model="tocRail" />
        </UFormField>
        <UFormField
          v-show="vis('prose.ai.enabled')"
          :label="label('prose.ai.enabled')"
          :description="desc('prose.ai.enabled')"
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

const { vis, label, desc } = useSettingsFields(props)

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
