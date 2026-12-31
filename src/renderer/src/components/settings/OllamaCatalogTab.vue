<template>
  <div
    ref="root"
    class="space-y-8"
  >
    <UAlert
      v-if="loadError"
      color="error"
      variant="subtle"
      title="Couldn't read the model catalog"
      :description="loadError"
      :actions="[{ label: 'Retry', onClick: () => load() }]"
    />
    <UAlert
      v-for="w in catalog?.warnings ?? []"
      :key="w"
      color="warning"
      variant="subtle"
      :title="w"
    />
    <template v-if="vis('ollama.catalog')">
      <OllamaQuarantine />
      <OllamaCatalog />
    </template>
    <OllamaEvalCycle v-if="anyVis('ollama.evaluation', 'ollama.evalBestBy')" />
    <OllamaDiskBudget
      v-if="anyVis(...DISK_KEYS)"
      :filter="filter"
    />
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, useTemplateRef, watch } from 'vue'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import OllamaCatalog from './OllamaCatalog.vue'
import OllamaDiskBudget from './OllamaDiskBudget.vue'
import OllamaEvalCycle from './OllamaEvalCycle.vue'
import OllamaQuarantine from './OllamaQuarantine.vue'

const props = defineProps<{ filter?: Set<string> | null }>()

const DISK_KEYS = [
  'ollama.diskBudgetMiB',
  'ollama.diskReserveMiB',
  'ollama.evalAutoEvict',
  'ollama.hwfit.manualVramMiB'
]

const { vis, anyVis } = useSettingsFields(props)
const { catalog, loadError, load, shownModel } = useOllamaCatalog()

const root = useTemplateRef('root')
let shown: typeof shownModel.value = null

/** The review list comes before the table, so a model that needs a review is shown there. */
function showModel(): void {
  const target = shownModel.value
  if (!target || target === shown) return
  const rows = root.value?.querySelectorAll<HTMLElement>('[data-model]') ?? []
  const el = [...rows].find((row) => row.dataset.model === target.id)
  if (!el) return
  shown = target
  el.focus({ preventScroll: true })
  el.scrollIntoView({ block: 'center' })
}

watch([shownModel, catalog], showModel, { flush: 'post' })

onMounted(() => {
  void load()
  showModel()
})
onUnmounted(() => (shownModel.value = null))
</script>
