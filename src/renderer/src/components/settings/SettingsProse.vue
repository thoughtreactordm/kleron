<template>
  <SettingsSection section="prose">
    <UCard>
      <div class="space-y-4">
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

const navigatorRail = computed({
  get: () => settingsStore.get('prose.rails.navigator') as boolean,
  set: (v: boolean) => settingsStore.set('prose.rails.navigator', v)
})

const tocRail = computed({
  get: () => settingsStore.get('prose.rails.toc') as boolean,
  set: (v: boolean) => settingsStore.set('prose.rails.toc', v)
})
</script>
