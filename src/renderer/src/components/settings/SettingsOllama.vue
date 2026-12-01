<template>
  <SettingsSection section="ollama">
    <div class="space-y-8">
      <div
        v-show="vis('ollama.baseUrl')"
        class="space-y-1"
      >
        <!-- The service: its state, Re-check, and the install actions while it's missing. -->
        <UFormField
          label="Ollama"
          :description="serviceNote"
        >
          <div class="flex items-center justify-end gap-2">
            <UButton
              v-if="status && !status.installed"
              label="Install Ollama"
              icon="i-lucide-download"
              size="sm"
              :loading="installBusy"
              @click="installOllama"
            />
            <UTooltip
              v-if="status && !status.installed"
              text="Open the download page"
            >
              <UButton
                icon="i-lucide-external-link"
                size="sm"
                variant="ghost"
                color="neutral"
                aria-label="Open the Ollama download page"
                @click="ollama.openExternal(DOWNLOAD_URL)"
              />
            </UTooltip>
            <UBadge
              :label="serviceBadge.label"
              :color="serviceBadge.color"
              variant="subtle"
              size="sm"
            />
            <UTooltip text="Check for Ollama again">
              <UButton
                icon="i-lucide-refresh-cw"
                size="sm"
                variant="ghost"
                color="neutral"
                aria-label="Check for Ollama again"
                :loading="detecting"
                @click="recheck"
              />
            </UTooltip>
          </div>
        </UFormField>

        <UFormField
          :label="label('ollama.baseUrl')"
          :description="desc('ollama.baseUrl')"
        >
          <UInput
            :model-value="settingsStore.get('ollama.baseUrl') as string"
            type="url"
            :placeholder="BASE_URL_PLACEHOLDER"
            class="w-64 font-mono"
            @update:model-value="settingsStore.set('ollama.baseUrl', $event)"
          />
        </UFormField>
      </div>

      <SettingsOllamaModels v-show="vis('ollama.model')" />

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

      <!-- Moved from Agent Runtimes (spec-settings-providers PR9). -->
      <div v-show="anyVis('agents.httpAgentic.temperature', 'ollama.numCtx', 'ollama.keepAlive')">
        <p class="type-section-label text-muted mb-1">Local Agent Loop</p>
        <p class="text-xs text-muted mb-2">
          Kleron's own tool loop that drives Ollama, OpenRouter and Vercel AI Gateway models in
          chat.
        </p>
        <UFormField
          v-show="vis('agents.httpAgentic.temperature')"
          :id="settingRowId('agents.httpAgentic.temperature')"
          :label="label('agents.httpAgentic.temperature')"
          :description="`${desc('agents.httpAgentic.temperature')} Now ${temperature.toFixed(1)}.`"
        >
          <USlider
            v-model="temperature"
            :min="0"
            :max="2"
            :step="0.1"
            class="w-64"
          />
        </UFormField>
        <UFormField
          v-show="vis('ollama.numCtx')"
          :id="settingRowId('ollama.numCtx')"
          :label="label('ollama.numCtx')"
          :description="desc('ollama.numCtx')"
        >
          <UInputNumber
            v-model="numCtx"
            :min="2048"
            :max="131072"
            :step="1024"
            class="w-40"
          />
        </UFormField>
        <UFormField
          v-show="vis('ollama.keepAlive')"
          :id="settingRowId('ollama.keepAlive')"
          :label="label('ollama.keepAlive')"
          :description="desc('ollama.keepAlive')"
        >
          <USelect
            v-model="keepAlive"
            :items="KEEP_ALIVE_ITEMS"
            value-key="value"
            class="w-64"
          />
        </UFormField>
      </div>
    </div>
  </SettingsSection>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { useTerminalStore } from '@renderer/stores/terminal'
import { useLayoutStore } from '@renderer/stores/layout'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { notifyError } from '@renderer/utils/notifyError'
import { swallowTransient } from '@shared/errorStrategy'
import { OLLAMA_KEEP_ALIVE_PRESETS } from '@shared/ollama'
import { settingRowId } from '@renderer/composables/useSettingsItems'
import SettingsSection from './SettingsSection.vue'
import SettingsOllamaModels from './SettingsOllamaModels.vue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

// ── Local agent loop ──────────────────────────────────────────────────────────

const temperature = computed<number>({
  get: () => settingsStore.get('agents.httpAgentic.temperature') as number,
  // USlider emits the value as a single-element array ([0.3]); unwrap to a scalar
  // so the schema's number validator accepts it.
  set: (v: number | number[]) =>
    settingsStore.set('agents.httpAgentic.temperature', Array.isArray(v) ? v[0] : v)
})

const numCtx = computed<number>({
  get: () => settingsStore.get('ollama.numCtx') as number,
  set: (v: number) => settingsStore.set('ollama.numCtx', v)
})

const KEEP_ALIVE_ITEMS = [...OLLAMA_KEEP_ALIVE_PRESETS]

const keepAlive = computed<string>({
  get: () => settingsStore.get('ollama.keepAlive') as string,
  set: (v: string) => settingsStore.set('ollama.keepAlive', v)
})

const settingsStore = useSettingsStore()
const appStore = useAppStore()
const terminalStore = useTerminalStore()
const layoutStore = useLayoutStore()
// The installed-model list is owned by the shared composable, so the override
// dropdowns here, the model list, and the chat brand menu all reflect
// installs/updates/deletes from a single source of truth.
const ollama = useOllamaModels()
const { installed, installedLoading, status } = ollama

// URLs in component props stay in script: vue-tsc 3.3.12+ turns the `//` into a
// comment and stops type-checking the rest of the template (vuejs/language-tools#6322).
const BASE_URL_PLACEHOLDER = 'http://localhost:11434'
const DOWNLOAD_URL = 'https://ollama.com/download'

const detecting = ref(false)
const installBusy = ref(false)
const installNote = ref('')

type BadgeColor = 'success' | 'warning' | 'neutral'
const serviceBadge = computed<{ label: string; color: BadgeColor }>(() => {
  const s = status.value
  if (!s) return { label: 'Checking…', color: 'neutral' }
  if (!s.installed) return { label: 'Not installed', color: 'warning' }
  return s.running ? { label: 'Running', color: 'success' } : { label: 'Stopped', color: 'neutral' }
})

const serviceNote = computed(() => {
  const s = status.value
  if (!s) return 'Runs models on this machine.'
  if (!s.installed) return installNote.value || 'Install Ollama to download and run local models.'
  const ver = s.version && s.version !== 'installed' ? `Version ${s.version}. ` : ''
  if (!s.running) return `${ver}It starts the first time you pull or run a model.`
  return ver ? ver.trim() : 'Runs models on this machine.'
})

onMounted(() => {
  void recheck()
  void ollama
    .installCommand()
    .then((cmd) => {
      installNote.value = cmd.note ?? ''
    })
    .catch(swallowTransient(undefined, 'ollama install command'))
})

async function recheck(): Promise<void> {
  detecting.value = true
  try {
    await ollama.detect()
  } catch (error) {
    notifyError({ title: "Couldn't check for Ollama", error })
  } finally {
    detecting.value = false
  }
}

async function installOllama(): Promise<void> {
  installBusy.value = true
  try {
    const cmd = await ollama.installCommand()
    if (cmd.opensTerminal && cmd.command) {
      terminalStore.openTab({ cwd: appStore.currentProject?.path ?? '', command: cmd.command })
      layoutStore.ensurePanel('terminal')
    } else {
      ollama.openExternal(DOWNLOAD_URL)
    }
  } catch (error) {
    notifyError({ title: "Couldn't start the Ollama install", error })
  } finally {
    installBusy.value = false
  }
}

const OVERRIDE_FEATURES = [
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
