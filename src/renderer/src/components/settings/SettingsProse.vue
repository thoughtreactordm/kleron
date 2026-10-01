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
          v-show="vis('prose.rails.toc')"
          :label="label('prose.rails.toc')"
          description="Show the table-of-contents rail on the right of the Prose panel, listing the open doc's headings."
        >
          <template #hint>
            <SettingTierBadge setting-key="prose.rails.toc" />
          </template>
          <USwitch v-model="tocRail" />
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

const navigatorRail = computed({
  get: () => settingsStore.get('prose.rails.navigator') as boolean,
  set: (v: boolean) => settingsStore.set('prose.rails.navigator', v)
})

const tocRail = computed({
  get: () => settingsStore.get('prose.rails.toc') as boolean,
  set: (v: boolean) => settingsStore.set('prose.rails.toc', v)
})
</script>
