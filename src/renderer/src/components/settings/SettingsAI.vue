<template>
  <SettingsSection
    label="AI / Local Models"
    description="Configure Ollama and per-feature model settings."
  >
    <div class="space-y-4">
      <UCard>
        <div class="space-y-4">
          <div v-show="vis('ollama.baseUrl')">
            <label class="block text-sm font-medium mb-1">Ollama Base URL</label>
            <UInput
              :model-value="settingsStore.get('ollama.baseUrl') as string"
              size="sm"
              type="url"
              placeholder="http://localhost:11434"
              @update:model-value="settingsStore.set('ollama.baseUrl', $event)"
            />
            <p class="text-xs text-muted mt-1">Default: http://localhost:11434</p>
          </div>
          <div v-show="vis('ollama.model')">
            <div class="flex items-center justify-between mb-1">
              <label class="block text-sm font-medium">Default Model</label>
              <UButton
                icon="i-lucide-refresh-cw"
                size="xs"
                variant="ghost"
                color="neutral"
                :loading="ollamaModelsLoading"
                @click="fetchOllamaModels"
              />
            </div>
            <USelectMenu
              :model-value="settingsStore.get('ollama.model') as string"
              :items="ollamaModelItems"
              value-key="value"
              size="sm"
              placeholder="e.g. llama3.2, mistral"
              :loading="ollamaModelsLoading"
              create-item
              class="w-full"
              @update:model-value="settingsStore.set('ollama.model', $event)"
            />
            <p
              v-if="ollamaModelsError"
              class="text-xs text-error mt-1"
            >
              Could not reach Ollama — check the base URL above.
            </p>
            <p
              v-else-if="!ollamaModelsLoading && ollamaModels.length === 0"
              class="text-xs text-muted mt-1"
            >
              No models found. Make sure Ollama is running.
            </p>
          </div>
          <div v-show="vis('ollama.models')">
            <USeparator />
            <p class="text-xs font-medium uppercase tracking-widest text-muted mt-4">
              Per-Feature Model Overrides
            </p>
            <div class="space-y-4 mt-4">
              <div>
                <label class="block text-sm font-medium mb-1">Insights Model</label>
                <USelectMenu
                  :model-value="
                    (settingsStore.get('ollama.models') as Record<string, string>)?.insights ?? ''
                  "
                  :items="ollamaOverrideItems"
                  value-key="value"
                  size="sm"
                  placeholder="Uses default model"
                  :loading="ollamaModelsLoading"
                  create-item
                  class="w-full"
                  @update:model-value="updateModelOverride('insights', $event as string)"
                />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1">Tab Naming Model</label>
                <USelectMenu
                  :model-value="
                    (settingsStore.get('ollama.models') as Record<string, string>)?.tabNaming ?? ''
                  "
                  :items="ollamaOverrideItems"
                  value-key="value"
                  size="sm"
                  placeholder="Uses default model"
                  :loading="ollamaModelsLoading"
                  create-item
                  class="w-full"
                  @update:model-value="updateModelOverride('tabNaming', $event as string)"
                />
              </div>
              <div>
                <label class="block text-sm font-medium mb-1">Commit Draft Model</label>
                <USelectMenu
                  :model-value="
                    (settingsStore.get('ollama.models') as Record<string, string>)?.commitDraft ??
                    ''
                  "
                  :items="ollamaOverrideItems"
                  value-key="value"
                  size="sm"
                  placeholder="Uses default model"
                  :loading="ollamaModelsLoading"
                  create-item
                  class="w-full"
                  @update:model-value="updateModelOverride('commitDraft', $event as string)"
                />
              </div>
            </div>
          </div>
        </div>
      </UCard>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllama } from '@renderer/composables/useOllama'
import SettingsSection from './SettingsSection.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()
const ollama = useOllama()

const ollamaModels = ref<string[]>([])
const ollamaModelsLoading = ref(false)
const ollamaModelsError = ref(false)

const ollamaModelItems = computed(() => ollamaModels.value.map((m) => ({ label: m, value: m })))

const ollamaOverrideItems = computed(() => [
  { label: 'Uses default model', value: '' },
  ...ollamaModelItems.value
])

async function fetchOllamaModels(): Promise<void> {
  ollamaModelsLoading.value = true
  ollamaModelsError.value = false
  try {
    const models = await ollama.listModels()
    ollamaModels.value = models.map((m) => m.name).sort()
  } catch {
    ollamaModelsError.value = true
  } finally {
    ollamaModelsLoading.value = false
  }
}

function updateModelOverride(feature: string, value: string): void {
  const current = (settingsStore.get('ollama.models') as Record<string, string>) ?? {}
  const updated = { ...current }
  if (value.trim()) {
    updated[feature] = value.trim()
  } else {
    delete updated[feature]
  }
  settingsStore.set('ollama.models', updated)
}

defineExpose({ fetchOllamaModels, ollamaModels, ollamaModelsLoading })
</script>
