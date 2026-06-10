<template>
  <SettingsSection
    label="AI / Local Models"
    description="Configure Ollama and per-feature model settings."
  >
    <div class="space-y-4">
      <SettingsOllamaModels v-if="!filter" />

      <UCard>
        <div class="space-y-4">
          <p class="type-section-label text-muted">Kleron Agent Bridge</p>
          <UFormField
            v-show="vis('agents.mcp.enabled')"
            label="Agent Bridge (MCP)"
            description="Attach Kleron's internal MCP server to agent sessions — gives non-Claude agents interactive questions, task checklists, and app tools. Nothing is written to your agent CLI configs."
          >
            <USwitch v-model="agentsMcpEnabled" />
          </UFormField>
          <UFormField
            v-show="vis('agents.mcp.interactionTimeoutMinutes')"
            label="Interaction Timeout (minutes)"
            description="How long a blocking agent question (kleron_ask_user, plan approval) waits for your response before failing."
          >
            <UInput
              v-model.number="agentsMcpInteractionTimeoutMinutes"
              size="sm"
              type="number"
              :min="1"
              :max="240"
              class="w-24"
            />
          </UFormField>
          <UFormField
            v-show="vis('agents.mcp.strictClaudeConfig')"
            label="Strict Claude MCP Config"
            description="Pass --strict-mcp-config to Claude sessions so only Kleron's MCP server loads, ignoring your user/project MCP configs (hermetic runs)."
          >
            <USwitch v-model="agentsMcpStrictClaudeConfig" />
          </UFormField>
        </div>
      </UCard>

      <UCard>
        <div class="space-y-4">
          <!-- Base URL lives in the status card in normal mode; this copy keeps
               it reachable from settings search (search renders with a filter). -->
          <div
            v-if="filter"
            v-show="vis('ollama.baseUrl')"
          >
            <label class="block type-item-title mb-1">Ollama Base URL</label>
            <UInput
              :model-value="settingsStore.get('ollama.baseUrl') as string"
              size="sm"
              type="url"
              placeholder="http://localhost:11434"
              @update:model-value="settingsStore.set('ollama.baseUrl', $event)"
            />
            <p class="text-xs text-muted mt-1">Default: http://localhost:11434</p>
          </div>
          <div v-show="vis('ollama.models')">
            <p class="type-section-label text-muted">Per-Feature Model Overrides</p>
            <div class="space-y-4 mt-4">
              <div>
                <label class="block type-item-title mb-1">Insights Model</label>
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
                <label class="block type-item-title mb-1">Tab Naming Model</label>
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
                <label class="block type-item-title mb-1">Commit Draft Model</label>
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
import { computed } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import SettingsSection from './SettingsSection.vue'
import SettingsOllamaModels from './SettingsOllamaModels.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)

const settingsStore = useSettingsStore()
const ollama = useOllamaModels()

const agentsMcpEnabled = computed({
  get: () => settingsStore.get('agents.mcp.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('agents.mcp.enabled', v)
})

const agentsMcpInteractionTimeoutMinutes = computed({
  get: () => settingsStore.get('agents.mcp.interactionTimeoutMinutes') as number,
  set: (v: number) => settingsStore.set('agents.mcp.interactionTimeoutMinutes', v)
})

const agentsMcpStrictClaudeConfig = computed({
  get: () => settingsStore.get('agents.mcp.strictClaudeConfig') as boolean,
  set: (v: boolean) => settingsStore.set('agents.mcp.strictClaudeConfig', v)
})

// The installed-model list is owned by the shared composable, so the override
// dropdowns here, the model manager, and the chat brand menu all reflect
// installs/updates/deletes from a single source of truth.
const ollamaModelsLoading = ollama.installedLoading
const ollamaModels = computed(() => ollama.installed.value.map((m) => m.name))

const ollamaModelItems = computed(() => ollamaModels.value.map((m) => ({ label: m, value: m })))

const ollamaOverrideItems = computed(() => [
  { label: 'Uses default model', value: '' },
  ...ollamaModelItems.value
])

async function fetchOllamaModels(): Promise<void> {
  await ollama.listInstalled()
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
