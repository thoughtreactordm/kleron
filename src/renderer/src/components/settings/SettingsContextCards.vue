<template>
  <SettingsSection
    label="Context Cards"
    description="Behavior for context cards attached to chat messages."
  >
    <div class="space-y-6">
      <UFormField
        v-show="vis('contextCards.maxPinned')"
        label="Max Pinned Cards"
        description="Maximum number of context cards that can be pinned at once (1–20)."
      >
        <UInput
          v-model.number="maxPinned"
          type="number"
          :min="1"
          :max="20"
          class="w-24"
        />
      </UFormField>

      <UFormField
        v-show="vis('contextCards.autoDismissOnSend')"
        label="Auto-dismiss on Send"
        description="Automatically dismiss unpinned context cards after sending a message."
      >
        <USwitch v-model="autoDismissOnSend" />
      </UFormField>

      <UFormField
        v-show="vis('contextCards.defaultPreviewExpanded')"
        label="Expand Preview by Default"
        description="Show the preview pane inside context cards expanded by default."
      >
        <USwitch v-model="defaultPreviewExpanded" />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()

const maxPinned = computed({
  get: () => settingsStore.get('contextCards.maxPinned') as number,
  set: (v: number) => settingsStore.set('contextCards.maxPinned', v)
})

const autoDismissOnSend = computed({
  get: () => settingsStore.get('contextCards.autoDismissOnSend') as boolean,
  set: (v: boolean) => settingsStore.set('contextCards.autoDismissOnSend', v)
})

const defaultPreviewExpanded = computed({
  get: () => settingsStore.get('contextCards.defaultPreviewExpanded') as boolean,
  set: (v: boolean) => settingsStore.set('contextCards.defaultPreviewExpanded', v)
})
</script>
