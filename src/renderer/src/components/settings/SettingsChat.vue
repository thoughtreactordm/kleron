<template>
  <SettingsSection
    label="Chat"
    description="Default model and behavior for the Chat view."
  >
    <div class="space-y-6">
      <UFormField
        label="Default Chat Model"
        description="The agent pre-selected when opening a new chat session."
      >
        <USelect
          v-model="chatDefaultModel"
          :items="chatModelItems"
          value-key="value"
          class="w-64"
        />
      </UFormField>
      <UFormField
        label="GIPHY API Key"
        description="Required for the gag GIF picker in chat. GIPHY search will stay disabled until this is set."
      >
        <UInput
          v-model="chatGiphyApiKey"
          type="password"
          placeholder="Enter your GIPHY API key"
          class="w-full max-w-xl font-mono"
        />
      </UFormField>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import SettingsSection from './SettingsSection.vue'

const settingsStore = useSettingsStore()
const { agents } = useAgentConfig()

const chatModelItems = computed(() => agents.value.map((a) => ({ label: a.label, value: a.id })))

const chatDefaultModel = computed({
  get: () => settingsStore.get('chat.defaultModel') as string,
  set: (v: string) => settingsStore.set('chat.defaultModel', v)
})

const chatGiphyApiKey = computed({
  get: () => settingsStore.get('chat.giphyApiKey') as string,
  set: (v: string) => settingsStore.set('chat.giphyApiKey', v)
})
</script>
