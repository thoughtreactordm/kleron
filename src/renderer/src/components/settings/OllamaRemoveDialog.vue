<template>
  <UModal
    v-model:open="open"
    title="Delete these models?"
  >
    <template #body>
      <div class="space-y-3 text-sm">
        <UCheckbox
          v-for="m in models"
          :key="m.model"
          :model-value="picked.includes(m.model)"
          :label="`${m.model} (${formatGiB(m.sizeBytes)})`"
          @update:model-value="(on) => pick(m.model, on === true)"
        />
        <p>
          Frees up to {{ formatGiB(total) }}. Files another model also uses stay. Using a deleted
          model again means downloading it again.
        </p>
      </div>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          variant="ghost"
          color="neutral"
          @click="open = false"
        />
        <UButton
          label="Delete"
          icon="i-tabler-trash"
          color="error"
          :loading="deleting"
          :disabled="picked.length === 0"
          @click="remove"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { formatGiB } from '@shared/catalog/budget'
import type { EvictionCandidate } from '@shared/catalog/types'
import { useOllamaCatalog } from '@renderer/composables/useOllamaCatalog'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { notifyError } from '@renderer/utils/notifyError'

const props = defineProps<{ models: EvictionCandidate[] }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ removed: [models: string[]] }>()

const { load } = useOllamaCatalog()
const { deleteModel } = useOllamaModels()

const picked = ref<string[]>([])
const deleting = ref(false)
const total = computed(() =>
  props.models
    .filter((m) => picked.value.includes(m.model))
    .reduce((sum, m) => sum + m.sizeBytes, 0)
)

/** One model was named by the click that opened this. A list starts with nothing ticked. */
watch(open, (now) => {
  if (now) picked.value = props.models.length === 1 ? [props.models[0].model] : []
})

function pick(model: string, on: boolean): void {
  picked.value = on ? [...picked.value, model] : picked.value.filter((m) => m !== model)
}

async function remove(): Promise<void> {
  deleting.value = true
  const removed: string[] = []
  try {
    for (const model of [...picked.value]) {
      if (!(await deleteModel(model))) {
        throw new Error(`Ollama did not delete ${model}. Check that Ollama is running, then retry.`)
      }
      removed.push(model)
      pick(model, false)
    }
    open.value = false
  } catch (error) {
    notifyError({ title: "Couldn't delete every model", error })
  } finally {
    deleting.value = false
    if (removed.length > 0) emit('removed', removed)
    await load()
  }
}
</script>
