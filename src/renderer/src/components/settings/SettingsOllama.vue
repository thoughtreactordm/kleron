<template>
  <!-- The tab is a drill list: each installed model opens its runtime page in place. -->
  <SettingsDrill
    v-model="openModel"
    section="ollama"
    :item-label="openModel ?? ''"
    fallback-label="Model"
    :filter="filter"
  >
    <template #list="{ glowId, open }">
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

        <SettingsOllamaModels
          v-show="vis('ollama.model')"
          :glow="glowId"
          @open="open"
        />

        <div
          v-show="vis('ollama.models')"
          :id="settingRowId('ollama.models')"
        >
          <p class="type-section-label mb-1">{{ label('ollama.models') }}</p>
          <p class="text-xs text-muted mb-2">
            The model each background feature runs on. Unless you pick one, it uses the starred
            default ({{ starredModel }}).
          </p>
          <OverrideField
            v-for="feature in OVERRIDE_FEATURES"
            :key="feature.id"
            v-slot="{ inherited }"
            :label="feature.label"
            source="Default"
            source-hint="Uses the model starred above. Pick another to set your own."
            :inherited="starredModel"
            :overridden="feature.id in modelOverrides"
            @revert="setModelOverride(feature.id, undefined)"
          >
            <USelectMenu
              :model-value="modelOverrides[feature.id] ?? starredModel"
              :items="modelItems"
              value-key="value"
              :filter-fields="['label', 'description']"
              :search-input="{ placeholder: 'Search Ollama models…' }"
              size="sm"
              :loading="installedLoading"
              create-item
              :ui="{
                value: inherited ? 'text-muted' : undefined,
                content: 'min-w-72',
                viewport: 'max-h-60'
              }"
              class="w-64"
              @update:model-value="setModelOverride(feature.id, $event)"
              @create="setModelOverride(feature.id, $event)"
            />
          </OverrideField>
        </div>

        <!-- Moved from Agent Runtimes (spec-settings-providers PR9). -->
        <div v-show="anyVis('agents.httpAgentic.temperature', 'ollama.numCtx', 'ollama.keepAlive')">
          <p class="type-section-label mb-1">Local agent loop</p>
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
    </template>

    <template #crumb="{ id }">
      <span class="truncate font-mono">{{ id }}</span>
    </template>

    <template #actions="{ id }">
      <UButton
        label="Reset to defaults"
        icon="i-lucide-rotate-ccw"
        variant="ghost"
        color="neutral"
        size="sm"
        :disabled="!hasProfile(id)"
        @click="resetProfile(id)"
      />
    </template>

    <template #detail="{ id }">
      <OllamaModelRuntimePage
        :key="id"
        :model="id"
      />
    </template>
  </SettingsDrill>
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
import SettingsDrill from './SettingsDrill.vue'
import OllamaModelRuntimePage from './OllamaModelRuntimePage.vue'
import {
  normalizeOllamaModelProfiles,
  ollamaModelKey,
  setOllamaModelProfile,
  type OllamaModelProfile
} from '@shared/ollamaRuntime'
import SettingsOllamaModels from './SettingsOllamaModels.vue'
import OverrideField from './OverrideField.vue'
import { withOverride } from '@renderer/utils/overrideValue'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { vis, anyVis, label, desc } = useSettingsFields(props)

const settingsStore = useSettingsStore()
const appStore = useAppStore()
const terminalStore = useTerminalStore()
const layoutStore = useLayoutStore()

// ── Runtime pages (`ollama.modelProfiles`) ───────────────────────────────────

/** The model whose runtime page is open; null shows the tab's list. */
const openModel = ref<string | null>(null)

function storedProfile(model: string): OllamaModelProfile | undefined {
  return normalizeOllamaModelProfiles(settingsStore.get('ollama.modelProfiles'))[
    ollamaModelKey(model)
  ]
}

/** Whether the page has anything to reset (tuned placements and notes are not its to clear). */
function hasProfile(model: string): boolean {
  return Object.keys(storedProfile(model) ?? {}).some((k) => k !== 'placements' && k !== 'notes')
}

function resetProfile(model: string): void {
  const p = storedProfile(model)
  const profiles = setOllamaModelProfile(settingsStore.get('ollama.modelProfiles'), model, {
    placements: p?.placements,
    notes: p?.notes
  })
  // The store reports a failed write itself.
  void settingsStore.set('ollama.modelProfiles', profiles)
}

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
      layoutStore.ensurePanel(terminalStore.activeGroupId ?? 'terminal')
    } else {
      ollama.openExternal(DOWNLOAD_URL)
    }
  } catch (error) {
    notifyError({ title: "Couldn't start the Ollama install", error })
  } finally {
    installBusy.value = false
  }
}

// ── Model per feature (spec-settings-overrides OV4) ───────────────────────────

const OVERRIDE_FEATURES = [
  { id: 'tabNaming', label: 'Tab naming' },
  { id: 'commitDraft', label: 'Commit drafts' }
]

const starredModel = computed(() => (settingsStore.get('ollama.model') as string) || '')

const modelOverrides = computed(
  () => (settingsStore.get('ollama.models') as Record<string, string>) ?? {}
)

function formatModelSize(bytes?: number): string | undefined {
  if (!bytes || bytes <= 0) return undefined
  const gb = bytes / (1024 * 1024 * 1024)
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${Math.round(bytes / (1024 * 1024))} MB`
}

// Installed models, plus the starred and any stored override that aren't
// installed (yet), so the select can always show its current value.
const modelItems = computed(() => {
  const byName = new Map(installed.value.map((m) => [m.name, m]))
  const names = new Set(byName.keys())
  for (const extra of [starredModel.value, ...Object.values(modelOverrides.value)]) {
    if (extra) names.add(extra)
  }
  return [...names]
    .sort((a, b) => a.localeCompare(b))
    .map((name) => {
      const info = byName.get(name)
      const meta: string[] = []
      if (name === starredModel.value) meta.push('default')
      const size = formatModelSize(info?.size)
      if (size) meta.push(size)
      else if (!info) meta.push('not pulled')
      return {
        label: name,
        description: meta.join(' · ') || undefined,
        value: name
      }
    })
})

/** OV2: picking the starred model drops the override; `undefined` reverts. */
function setModelOverride(feature: string, value: string | undefined): void {
  const next = withOverride(modelOverrides.value, feature, value, starredModel.value)
  settingsStore.set('ollama.models', next).catch((error: unknown) => {
    notifyError({ title: "Couldn't save the feature model", error })
  })
}
</script>
