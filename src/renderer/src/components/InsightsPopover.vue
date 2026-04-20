<template>
  <UPopover
    :open="modelValue"
    @update:open="$emit('update:modelValue', $event)"
  >
    <template #default>
      <slot />
    </template>
    <template #content>
      <div class="w-80 p-4 space-y-3">
        <p class="text-base font-semibold">Insights</p>

        <!-- Active view badge -->
        <div
          v-if="insightsStore.activeView"
          class="flex items-center gap-2"
        >
          <UBadge
            variant="soft"
            color="primary"
            :label="insightsStore.activeView.name"
          />
          <UButton
            size="2xs"
            variant="ghost"
            color="neutral"
            icon="i-lucide-x"
            @click="insightsStore.deactivate()"
          />
        </div>

        <!-- Query input -->
        <div class="flex items-center gap-2">
          <UInput
            v-model="query"
            size="sm"
            placeholder="Describe files to focus on…"
            class="flex-1"
            @keydown.enter="runQuery"
          />
          <UButton
            size="xs"
            variant="solid"
            color="primary"
            label="Run"
            :loading="insightsStore.loading"
            :disabled="!query.trim() || insightsStore.loading"
            @click="runQuery"
          />
        </div>

        <!-- Error state -->
        <p
          v-if="errorMessage"
          class="text-xs text-red-500"
        >
          {{ errorMessage }}
        </p>

        <!-- Save current view -->
        <div
          v-if="insightsStore.activeView && isSaved"
          class="flex items-center gap-2"
        >
          <!-- Already saved — no action needed -->
        </div>
        <div
          v-else-if="insightsStore.activeView"
          class="flex items-center gap-2"
        >
          <UInput
            v-model="saveName"
            size="sm"
            placeholder="Save as…"
            class="flex-1"
          />
          <UButton
            size="xs"
            variant="ghost"
            color="neutral"
            label="Save"
            :disabled="!saveName.trim()"
            @click="handleSave"
          />
        </div>

        <!-- Saved views -->
        <div v-if="insightsStore.savedViews.length > 0">
          <div class="border-t border-default pt-3 mt-3 space-y-1">
            <p class="text-xs font-medium uppercase tracking-widest text-muted mb-2">Saved Views</p>
            <UButton
              v-for="view in insightsStore.savedViews"
              :key="view.name"
              :label="view.name"
              :variant="insightsStore.activeView?.name === view.name ? 'soft' : 'ghost'"
              :color="insightsStore.activeView?.name === view.name ? 'primary' : 'neutral'"
              size="xs"
              class="w-full justify-start"
              @click="insightsStore.activate(view)"
            />
          </div>
        </div>
        <div v-else>
          <div class="border-t border-default pt-3 mt-3">
            <p class="text-xs text-muted">No saved views yet</p>
          </div>
        </div>
      </div>
    </template>
  </UPopover>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useInsightsStore } from '../stores/insights'
import { useOllama, OllamaCallError } from '../composables/useOllama'
import { useAppStore } from '../stores/app'

defineProps<{ modelValue: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void }>()

const insightsStore = useInsightsStore()
const appStore = useAppStore()
const { generate } = useOllama()

const query = ref('')
const saveName = ref('')
const errorMessage = ref('')

const isSaved = computed(() =>
  insightsStore.savedViews.some((v) => v.name === insightsStore.activeView?.name)
)

async function runQuery(): Promise<void> {
  if (!query.value.trim()) return
  const projectPath = appStore.currentProject?.path
  if (!projectPath) {
    errorMessage.value = 'No project is open.'
    return
  }

  insightsStore.loading = true
  errorMessage.value = ''

  try {
    // Get file listing
    const files = await window.api.fsListAllFiles(projectPath)
    const fileList = files.join('\n')

    const prompt = `You are a file analysis assistant. Given the following project file listing and a user query, return a JSON object with three fields:
- "name": a short descriptive name for this view (2-4 words)
- "showOnly": an array of file paths (from the listing) that match the user's query. Only include files that are relevant.
- "highlight": a subset of showOnly — the most important/central files for the query.

File listing:
${fileList.slice(0, 20000)}

User query: ${query.value}

Respond with ONLY valid JSON, no explanation.`

    const result = await generate(prompt, 'insights', { format: 'json' })

    let parsed: { name: string; showOnly: string[]; highlight: string[] }
    try {
      parsed = JSON.parse(result)
    } catch {
      throw new Error('Ollama returned invalid JSON')
    }

    if (!Array.isArray(parsed.showOnly)) {
      throw new Error('Invalid response: missing showOnly array')
    }

    const view = {
      name: parsed.name || '__unsaved_' + Date.now(),
      showOnly: parsed.showOnly,
      highlight: parsed.highlight ?? []
    }

    insightsStore.activate(view)
  } catch (err) {
    if (err instanceof OllamaCallError) {
      if (err.type === 'MODEL_NOT_FOUND') {
        errorMessage.value = `Model '${err.model}' not found. Update the model in Settings > AI.`
      } else if (err.type === 'NOT_INSTALLED') {
        errorMessage.value = 'Ollama is not installed. Visit ollama.com to install.'
      } else if (err.type === 'TIMEOUT') {
        errorMessage.value = 'Ollama timed out (60s). Try a faster model or a shorter query.'
      } else {
        errorMessage.value = 'Could not reach Ollama. Check Settings > AI.'
      }
    } else {
      errorMessage.value = err instanceof Error ? err.message : 'Unknown error'
    }
  } finally {
    insightsStore.loading = false
  }
}

async function handleSave(): Promise<void> {
  if (!saveName.value.trim() || !insightsStore.activeView) return
  const view = { ...insightsStore.activeView, name: saveName.value.trim() }
  await insightsStore.saveView(view)
  insightsStore.activate(view)
  saveName.value = ''
}
</script>
