<template>
  <UCard>
    <div class="space-y-4">
      <p class="type-section-label text-muted">Professor</p>
      <UFormField
        v-show="vis('professor.enabled')"
        label="Professor"
        description="Enable the Professor learning store and its kleron_professor_* agent tools (record, list, read, approve, delete, and review lessons). Lessons agents record stay pending until you approve them in the Professor panel. Turn off to hide the panel and remove the agent tools."
      >
        <USwitch v-model="professorEnabled" />
      </UFormField>
      <UFormField
        v-show="vis('professor.reinforcement.enabled')"
        label="Recording Reinforcement"
        description="Actively prompt agents to record lessons: inject a standing 'record corrections as they happen' directive into the system prompt and append a recording nudge (with the pending-approval count) to Professor and progress tool results. Turn off to keep Professor's recall and tools while silencing the prompting."
      >
        <USwitch
          v-model="reinforcementEnabled"
          :disabled="!professorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.reviews.enabled')"
        label="Reviews"
        description="Enable spaced-repetition review sessions for approved Professor lessons."
      >
        <USwitch
          v-model="reviewsEnabled"
          :disabled="!professorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.reviews.frequencyHours')"
        label="Review Frequency"
        description="Minimum hours between periodic review-session prompts. On-demand review still uses due lessons."
      >
        <UInput
          v-model.number="reviewFrequencyHours"
          type="number"
          :min="1"
          :max="720"
          :step="1"
          :disabled="!professorEnabled || !reviewsEnabled"
          class="w-28"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.reviews.sessionSize')"
        label="Session Size"
        description="Maximum approved lessons included in one review session."
      >
        <UInput
          v-model.number="reviewSessionSize"
          type="number"
          :min="1"
          :max="20"
          :step="1"
          :disabled="!professorEnabled || !reviewsEnabled"
          class="w-24"
        />
      </UFormField>

      <p class="type-section-label text-muted pt-2">Auto-Extraction</p>
      <UFormField
        v-show="vis('professor.extraction.enabled')"
        label="Automatic Lesson Extraction"
        description="Read each chat session and propose candidate lessons automatically. Extracted lessons land pending your approval in the Professor panel — nothing is stored as approved on its own."
      >
        <USwitch
          v-model="extractionEnabled"
          :disabled="!professorEnabled"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.extraction.backend')"
        label="Extraction Engine"
        description="Which model runs the extraction pass: a local Ollama model (professor model override under AI settings) or a one-shot sub-CLI invocation."
      >
        <USelect
          v-model="extractionBackend"
          :items="backendItems"
          :disabled="!professorEnabled || !extractionEnabled"
          class="w-40"
        />
      </UFormField>
      <UFormField
        v-if="extractionBackend === 'local'"
        v-show="vis('ollama.models')"
        label="Local Model"
        description="Ollama model that runs the local extraction backend. Falls back to your default Ollama model when unset."
      >
        <USelectMenu
          :model-value="professorModel"
          :items="ollamaOverrideItems"
          value-key="value"
          create-item
          :loading="ollamaModelsLoading"
          :disabled="!professorEnabled || !extractionEnabled"
          placeholder="Uses default model"
          class="w-64"
          @update:model-value="setProfessorModel($event as string)"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.extraction.idleDebounceMinutes')"
        label="Idle Debounce (minutes)"
        description="Minutes of inactivity before a long-lived session is extracted mid-life. It is also extracted when the session closes."
      >
        <UInput
          v-model.number="extractionIdleDebounceMinutes"
          type="number"
          :min="1"
          :max="120"
          :step="1"
          :disabled="!professorEnabled || !extractionEnabled"
          class="w-28"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.extraction.minMessages')"
        label="Minimum User Turns"
        description="Skip trivial sessions with fewer than this many new user messages since the last extraction."
      >
        <UInput
          v-model.number="extractionMinMessages"
          type="number"
          :min="1"
          :max="50"
          :step="1"
          :disabled="!professorEnabled || !extractionEnabled"
          class="w-24"
        />
      </UFormField>
      <UFormField
        v-show="vis('professor.extraction.maxLessonsPerRun')"
        label="Max Lessons per Run"
        description="Flood guard — the most lessons a single extraction run may add to the pending queue."
      >
        <UInput
          v-model.number="extractionMaxLessonsPerRun"
          type="number"
          :min="1"
          :max="20"
          :step="1"
          :disabled="!professorEnabled || !extractionEnabled"
          class="w-24"
        />
      </UFormField>
    </div>
  </UCard>
</template>

<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const vis = (id: string): boolean => !props.filter || props.filter.has(id)
const settingsStore = useSettingsStore()

const ollama = useOllamaModels()
const ollamaModelsLoading = ollama.installedLoading
const ollamaOverrideItems = computed(() => [
  { label: 'Uses default model', value: '' },
  ...ollama.installed.value.map((m) => ({ label: m.name, value: m.name }))
])
onMounted(() => {
  void ollama.listInstalled()
})

const professorModel = computed(
  () => (settingsStore.get('ollama.models') as Record<string, string>)?.professor ?? ''
)
function setProfessorModel(value: string): void {
  const current = (settingsStore.get('ollama.models') as Record<string, string>) ?? {}
  const updated = { ...current }
  if (value.trim()) updated.professor = value.trim()
  else delete updated.professor
  settingsStore.set('ollama.models', updated)
}

const professorEnabled = computed({
  get: () => settingsStore.get('professor.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('professor.enabled', v)
})

const reinforcementEnabled = computed({
  get: () => settingsStore.get('professor.reinforcement.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('professor.reinforcement.enabled', v)
})

const reviewsEnabled = computed({
  get: () => settingsStore.get('professor.reviews.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('professor.reviews.enabled', v)
})

const reviewFrequencyHours = computed({
  get: () => settingsStore.get('professor.reviews.frequencyHours') as number,
  set: (v: number) => settingsStore.set('professor.reviews.frequencyHours', v)
})

const reviewSessionSize = computed({
  get: () => settingsStore.get('professor.reviews.sessionSize') as number,
  set: (v: number) => settingsStore.set('professor.reviews.sessionSize', v)
})

const backendItems = [
  { label: 'Local (Ollama)', value: 'local' },
  { label: 'Sub-CLI', value: 'cli' }
]

const extractionEnabled = computed({
  get: () => settingsStore.get('professor.extraction.enabled') as boolean,
  set: (v: boolean) => settingsStore.set('professor.extraction.enabled', v)
})

const extractionBackend = computed({
  get: () => settingsStore.get('professor.extraction.backend') as 'local' | 'cli',
  set: (v: 'local' | 'cli') => settingsStore.set('professor.extraction.backend', v)
})

const extractionIdleDebounceMinutes = computed({
  get: () => settingsStore.get('professor.extraction.idleDebounceMinutes') as number,
  set: (v: number) => settingsStore.set('professor.extraction.idleDebounceMinutes', v)
})

const extractionMinMessages = computed({
  get: () => settingsStore.get('professor.extraction.minMessages') as number,
  set: (v: number) => settingsStore.set('professor.extraction.minMessages', v)
})

const extractionMaxLessonsPerRun = computed({
  get: () => settingsStore.get('professor.extraction.maxLessonsPerRun') as number,
  set: (v: number) => settingsStore.set('professor.extraction.maxLessonsPerRun', v)
})
</script>
