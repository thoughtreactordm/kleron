<template>
  <SettingsSection section="ollama">
    <div class="space-y-4">
      <SettingsOllamaModels v-show="anyVis('ollama.baseUrl', 'ollama.model')" />

      <UCard v-show="vis('ollama.models')">
        <p class="type-section-label text-muted">{{ label('ollama.models') }}</p>
        <p class="text-xs text-muted mt-1">
          The model each background feature runs on. Blank uses the default model starred above.
        </p>
        <div class="space-y-4 mt-4">
          <div
            v-for="feature in OVERRIDE_FEATURES"
            :key="feature.id"
          >
            <label class="block type-item-title mb-1">{{ feature.label }}</label>
            <USelectMenu
              :model-value="modelOverrides[feature.id] ?? ''"
              :items="ollamaOverrideItems"
              value-key="value"
              size="sm"
              placeholder="Uses default model"
              :loading="installedLoading"
              create-item
              class="w-full"
              @update:model-value="updateModelOverride(feature.id, $event as string)"
            />
          </div>
        </div>
      </UCard>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import SettingsSection from './SettingsSection.vue'
import SettingsOllamaModels from './SettingsOllamaModels.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label } = useSettingsFields(props)

const settingsStore = useSettingsStore()
// The installed-model list is owned by the shared composable, so the override
// dropdowns here, the model manager, and the chat brand menu all reflect
// installs/updates/deletes from a single source of truth.
const { installed, installedLoading } = useOllamaModels()

const OVERRIDE_FEATURES = [
  { id: 'insights', label: 'Insights Model' },
  { id: 'tabNaming', label: 'Tab Naming Model' },
  { id: 'commitDraft', label: 'Commit Draft Model' }
]

const modelOverrides = computed(
  () => (settingsStore.get('ollama.models') as Record<string, string>) ?? {}
)

const ollamaOverrideItems = computed(() => [
  { label: 'Uses default model', value: '' },
  ...installed.value.map((m) => ({ label: m.name, value: m.name }))
])

function updateModelOverride(feature: string, value: string): void {
  const updated = { ...modelOverrides.value }
  if (value.trim()) {
    updated[feature] = value.trim()
  } else {
    delete updated[feature]
  }
  settingsStore.set('ollama.models', updated)
}
</script>
