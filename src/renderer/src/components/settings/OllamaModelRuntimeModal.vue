<template>
  <UModal
    v-model:open="open"
    :title="`Runtime — ${model}`"
    description="Applied to every request Kleron sends this model. Chat and Delegates override the Model tab; anything left unset is inherited."
    :ui="{ content: 'sm:max-w-xl' }"
  >
    <template #body>
      <UTabs
        v-model="tab"
        :items="TABS"
        variant="link"
        size="sm"
      >
        <template #content="{ item }">
          <div class="pt-3">
            <OllamaRuntimeFields
              v-if="item.value === 'model'"
              v-model="draft"
              inherit-label="Kleron's setting"
              :facts="facts"
              loading
            />
            <OllamaRuntimeFields
              v-else
              :model-value="surface(String(item.value))"
              inherit-label="Same as Model tab"
              :facts="facts"
              @update:model-value="setSurface(String(item.value), $event)"
            />
          </div>
        </template>
      </UTabs>
    </template>

    <template #footer>
      <div class="flex w-full items-center gap-2">
        <UButton
          label="Clear all"
          icon="i-lucide-rotate-ccw"
          variant="ghost"
          color="neutral"
          @click="clearAll"
        />
        <div class="flex-1" />
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="open = false"
        />
        <UButton
          label="Save"
          :loading="saving"
          @click="save"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
// OllamaModelRuntimeModal — edits one installed model's entry in
// `ollama.modelProfiles`: the model-level values, then the chat and delegate
// overrides. Nothing is written until Save.
import { ref, watch } from 'vue'
import type { TabsItem } from '@nuxt/ui'
import {
  normalizeOllamaModelProfiles,
  ollamaModelKey,
  setOllamaModelProfile,
  type OllamaModelProfile,
  type OllamaRuntimeOptions
} from '@shared/ollamaRuntime'
import { useSettingsStore } from '@renderer/stores/settings'
import { notifyError } from '@renderer/utils/notifyError'
import OllamaRuntimeFields from './OllamaRuntimeFields.vue'

const props = defineProps<{
  /** The installed model name, as Ollama lists it. */
  model: string
}>()

const open = defineModel<boolean>('open', { required: true })

type SurfaceTab = 'chat' | 'delegate'

const TABS: TabsItem[] = [
  { label: 'Model', value: 'model' },
  { label: 'Chat', value: 'chat' },
  { label: 'Delegates', value: 'delegate' }
]

const settingsStore = useSettingsStore()
// The items carry their own values, so UTabs' index default ('0') would match none.
const tab = ref<string | number>('model')
const draft = ref<OllamaModelProfile>({})
const facts = ref<{ thinking?: boolean; contextLength?: number; layerCount?: number }>({})
const saving = ref(false)

// Each open starts again from the saved profile, so Cancel needs no undo.
watch(
  open,
  async (isOpen) => {
    if (!isOpen) return
    tab.value = 'model'
    const saved = normalizeOllamaModelProfiles(settingsStore.get('ollama.modelProfiles'))
    draft.value = structuredClone(saved[ollamaModelKey(props.model)] ?? {})
    facts.value = {}
    try {
      const { thinking, contextLength, layerCount } = await window.api.ollamaModelCapabilities(
        props.model
      )
      facts.value = { thinking, contextLength, layerCount }
    } catch (error) {
      notifyError({
        title: "Couldn't read the model's details from Ollama",
        error,
        description:
          'Every field still works, but the limits for this model are unknown. Check that Ollama is running, then open this again.'
      })
    }
  },
  { immediate: true }
)

function surface(tab: string): OllamaRuntimeOptions {
  return draft.value.surfaces?.[tab as SurfaceTab] ?? {}
}

function setSurface(tab: string, value: OllamaRuntimeOptions): void {
  draft.value = {
    ...draft.value,
    surfaces: { ...draft.value.surfaces, [tab as SurfaceTab]: value }
  }
}

// Clears what this editor shows; tuned placements and notes are kept.
function clearAll(): void {
  const { placements, notes } = draft.value
  draft.value = { ...(placements && { placements }), ...(notes && { notes }) }
}

async function save(): Promise<void> {
  saving.value = true
  try {
    const profiles = setOllamaModelProfile(
      settingsStore.get('ollama.modelProfiles'),
      props.model,
      draft.value
    )
    // The store reports a failed write itself; staying open keeps the edits.
    if (await settingsStore.set('ollama.modelProfiles', profiles)) open.value = false
  } finally {
    saving.value = false
  }
}
</script>
