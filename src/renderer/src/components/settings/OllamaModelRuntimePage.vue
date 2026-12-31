<template>
  <div class="space-y-4">
    <p class="text-sm text-muted">
      Applied to every request Kleron sends this model. Chat and Delegates override the Model tab;
      anything left unset is inherited.
    </p>
    <UAlert
      v-if="contextClash"
      color="warning"
      variant="subtle"
      icon="i-tabler-refresh-alert"
      title="Chat and delegate jobs use different context sizes"
      :description="contextClash"
    />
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
            :model-value="profile"
            inherit-label="Kleron's setting"
            :facts="facts"
            loading
            @update:model-value="save"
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
  </div>
</template>

<script setup lang="ts">
// The drill page for one installed model's entry in `ollama.modelProfiles`: the model-level
// values, then the chat and delegate overrides. Every change saves at once, like the rest of
// Settings.
import { computed, ref, watch } from 'vue'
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
import { formatCtx } from '@renderer/utils/ollamaCatalogText'
import OllamaRuntimeFields from './OllamaRuntimeFields.vue'

const props = defineProps<{
  /** The installed model name, as Ollama lists it. */
  model: string
}>()

type SurfaceTab = 'chat' | 'delegate'

const TABS: TabsItem[] = [
  { label: 'Model', value: 'model' },
  { label: 'Chat', value: 'chat' },
  { label: 'Delegates', value: 'delegate' }
]

// The items carry their own values, so UTabs' index default ('0') would match none.
const tab = ref<string | number>('model')

const settingsStore = useSettingsStore()
const facts = ref<{ thinking?: boolean; contextLength?: number; layerCount?: number }>({})

const profile = computed<OllamaModelProfile>(
  () =>
    normalizeOllamaModelProfiles(settingsStore.get('ollama.modelProfiles'))[
      ollamaModelKey(props.model)
    ] ?? {}
)

watch(
  () => props.model,
  async (model) => {
    facts.value = {}
    try {
      const { thinking, contextLength, layerCount } =
        await window.api.ollamaModelCapabilities(model)
      facts.value = { thinking, contextLength, layerCount }
    } catch (error) {
      notifyError({
        title: "Couldn't read the model's details from Ollama",
        error,
        description:
          'Every field still works, but the limits for this model are unknown. Check that Ollama is running, then open this page again.'
      })
    }
  },
  { immediate: true }
)

/** Only sizes someone set: the automatic ones follow whatever is loaded. */
const contextClash = computed(() => {
  const { numCtx, surfaces } = profile.value
  const chat =
    surfaces?.chat?.numCtx ??
    numCtx ??
    (settingsStore.overrideKeys.has('ollama.numCtx')
      ? settingsStore.get('ollama.numCtx')
      : undefined)
  const delegate =
    surfaces?.delegate?.numCtx ??
    numCtx ??
    (settingsStore.get('ollama.delegateNumCtx') || undefined)
  if (!chat || !delegate || chat === delegate) return null
  return `Chat uses ${formatCtx(chat)} and delegate jobs use ${formatCtx(delegate)}, so Ollama reloads this model each time you switch between them. Set both to the same size to avoid that.`
})

function save(next: OllamaModelProfile): void {
  const profiles = setOllamaModelProfile(
    settingsStore.get('ollama.modelProfiles'),
    props.model,
    next
  )
  // Debounced so a slider drag is one write; the store reports a failed write itself.
  void settingsStore.set('ollama.modelProfiles', profiles, { debounceMs: 300 })
}

function surface(tab: string): OllamaRuntimeOptions {
  return profile.value.surfaces?.[tab as SurfaceTab] ?? {}
}

function setSurface(tab: string, value: OllamaRuntimeOptions): void {
  save({ ...profile.value, surfaces: { ...profile.value.surfaces, [tab as SurfaceTab]: value } })
}
</script>
