<template>
  <SettingsSection
    label="Pi Agent"
    description="Manage Pi coding agent models available in the Chat model picker."
  >
    <div class="space-y-4">
      <p class="text-sm text-muted">
        Pi is a unified coding agent harness that normalizes tool use across multiple model
        providers. Models listed here appear in the Chat model picker under the Pi brand. Use
        <code class="text-xs bg-elevated px-1 py-0.5 rounded">provider/model-id</code> format (e.g.
        <code class="text-xs bg-elevated px-1 py-0.5 rounded">anthropic/claude-opus-4-7</code>).
      </p>
      <UFormField
        label="Picker preview"
        description="How enabled Pi models appear in the shared agent selector. Selection is not saved."
      >
        <AgentSelector
          :selected-id="previewAgentId"
          :brands="['pi']"
          block
          variant="outline"
          class="w-72"
          @select="previewAgentId = $event"
        />
      </UFormField>
      <UCard>
        <div class="space-y-3">
          <div
            v-for="(model, idx) in piModels"
            :key="idx"
            class="flex items-center gap-2"
          >
            <USwitch
              :model-value="model.enabled"
              size="sm"
              @update:model-value="updatePiModel(idx, 'enabled', $event)"
            />
            <UInput
              :model-value="model.id"
              size="sm"
              class="flex-1 font-mono"
              placeholder="provider/model-id"
              @update:model-value="updatePiModel(idx, 'id', $event)"
            />
            <UInput
              :model-value="model.label"
              size="sm"
              class="w-48"
              placeholder="Display name"
              @update:model-value="updatePiModel(idx, 'label', $event)"
            />
            <UBadge
              v-if="modelWarning(model.id)"
              color="warning"
              variant="soft"
              size="sm"
            >
              {{ modelWarning(model.id) }}
            </UBadge>
            <UButton
              icon="i-lucide-trash-2"
              size="xs"
              variant="ghost"
              color="error"
              @click="removePiModel(idx)"
            />
          </div>
          <div class="flex items-center gap-2 pt-2">
            <UButton
              icon="i-lucide-plus"
              size="xs"
              variant="soft"
              label="Add model"
              @click="addPiModel"
            />
            <UButton
              icon="i-lucide-refresh-cw"
              size="xs"
              variant="ghost"
              color="neutral"
              label="Query Pi"
              :loading="piModelsLoading"
              @click="fetchPiModels"
            />
          </div>
          <p
            v-if="piModelsError"
            class="text-xs text-error"
          >
            Could not query Pi — make sure it is installed and on PATH.
          </p>
        </div>
      </UCard>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import SettingsSection from './SettingsSection.vue'
import AgentSelector from '@renderer/components/shared/AgentSelector.vue'
import { getOpenAIModelCapability } from '@shared/modelCapabilities'

const settingsStore = useSettingsStore()
const { agents } = useAgentConfig()

interface PiModelEntry {
  id: string
  label: string
  enabled: boolean
}

const piModels = computed(() => (settingsStore.get('pi.models') as PiModelEntry[]) ?? [])

const piAgents = computed(() => agents.value.filter((a) => a.brand === 'pi'))
const previewAgentId = ref<string | undefined>(undefined)

watch(
  piAgents,
  (list) => {
    if (!list.some((a) => a.id === previewAgentId.value)) {
      previewAgentId.value = list[0]?.id
    }
  },
  { immediate: true }
)

const piModelsLoading = ref(false)
const piModelsError = ref(false)

function clonePiModels(): PiModelEntry[] {
  return piModels.value.map((m) => ({ ...m }))
}

function updatePiModel(idx: number, field: keyof PiModelEntry, value: string | boolean): void {
  const models = clonePiModels()
  models[idx] = { ...models[idx], [field]: value }
  settingsStore.set('pi.models', models)
}

function addPiModel(): void {
  settingsStore.set('pi.models', [...clonePiModels(), { id: '', label: '', enabled: true }])
}

function removePiModel(idx: number): void {
  const models = clonePiModels()
  models.splice(idx, 1)
  settingsStore.set('pi.models', models)
}

function modelWarning(id: string): string {
  if (!id.startsWith('openai/')) return ''
  const capability = getOpenAIModelCapability(id)
  if (!capability) return 'Unknown'
  if (capability.floatingAlias) return 'Floating'
  return ''
}

async function fetchPiModels(): Promise<void> {
  piModelsLoading.value = true
  piModelsError.value = false
  try {
    const res = await window.api.piListModels()
    if (!res.ok) throw new Error(res.error)
    const existing = new Set(piModels.value.map((m) => m.id))
    const newModels: PiModelEntry[] = []
    for (const entry of res.result) {
      const id = `${entry.provider}/${entry.model}`
      if (!existing.has(id)) {
        newModels.push({ id, label: entry.model, enabled: false })
      }
    }
    if (newModels.length > 0) {
      settingsStore.set('pi.models', [...clonePiModels(), ...newModels])
    }
  } catch {
    piModelsError.value = true
  } finally {
    piModelsLoading.value = false
  }
}
</script>
