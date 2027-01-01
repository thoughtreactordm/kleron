<template>
  <UModal
    :open="open"
    title="Refine artifact"
    :description="`v${fromVersion} of ${title} · the result lands as a new version`"
    @update:open="$emit('update:open', $event)"
  >
    <template #body>
      <div class="flex flex-col gap-4">
        <UFormField
          label="What should change?"
          hint="the whole document gets rewritten"
        >
          <UTextarea
            v-model="instruction"
            :rows="4"
            autoresize
            autofocus
            placeholder="Tighten the layout, swap the palette to something warmer, add a legend…"
            class="w-full"
            @keydown.enter.meta.prevent="submit"
            @keydown.enter.ctrl.prevent="submit"
          />
        </UFormField>

        <UFormField
          label="Run on"
          :hint="executorHint"
        >
          <USelect
            v-model="executorId"
            :items="executorItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>

        <!-- Delegates are named by a brand-qualified id rather than picked from
             the agent catalog, so they get their own select. Codex cloud takes
             no model at all. -->
        <UFormField
          v-if="executorId === EXECUTOR_IDS.DELEGATE"
          label="Model"
          :hint="agentHint"
        >
          <USelectMenu
            v-model="delegateId"
            :items="delegateItems"
            value-key="value"
            :filter-fields="['label', 'description', 'value']"
            :search-input="{ placeholder: 'Search delegate models…' }"
            :ui="{ viewport: 'max-h-60' }"
            class="w-full"
          />
        </UFormField>

        <UFormField
          v-else-if="executorId !== EXECUTOR_IDS.CODEX_CLOUD"
          label="Model"
          :hint="agentHint"
        >
          <div class="flex items-center gap-1">
            <div class="min-w-0 flex-1">
              <AgentSelector
                :selected-id="agentId || null"
                :brands="executorId === EXECUTOR_IDS.CLAUDE_CLOUD ? ['claude'] : undefined"
                variant="outline"
                block
                @select="agentId = $event"
              />
            </div>
            <UButton
              v-if="agentId"
              icon="i-tabler-x"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Reset to the executor default"
              @click="agentId = ''"
            />
          </div>
        </UFormField>

        <UCheckbox
          v-model="remember"
          label="Remember this target"
          description="Sets the default the dialog opens on, in Settings → Artifacts."
        />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full items-center justify-end gap-2">
        <UButton
          variant="ghost"
          color="neutral"
          label="Cancel"
          @click="$emit('update:open', false)"
        />
        <UButton
          icon="i-tabler-wand"
          label="Refine"
          :disabled="!instruction.trim()"
          :loading="submitting"
          @click="submit"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import AgentSelector from '../../shared/AgentSelector.vue'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useOllamaModels } from '@renderer/composables/useOllamaModels'
import { useSettingsStore } from '@renderer/stores/settings'
import { EXECUTOR_IDS, EXECUTOR_OPTIONS, executorOption, type ExecutorId } from '@shared/executors'
import type { ArtifactRefineTarget } from '@shared/artifacts'

const props = defineProps<{
  open: boolean
  title: string
  fromVersion: number
  submitting?: boolean
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  submit: [payload: ArtifactRefineTarget & { instruction: string }]
}>()

/** Reka's Select reserves '' for the placeholder state. */
const NONE = '__none__'

const settingsStore = useSettingsStore()
const { agents, isAgentAvailable } = useAgentConfig()

const instruction = ref('')
const executorId = ref<ExecutorId>(EXECUTOR_IDS.LOCAL_AGENT)
const agentId = ref('')
const remember = ref(false)

/**
 * Re-seed from the saved default on every open rather than holding the last
 * run's target: the dialog is a per-run decision, and a one-off refinement on
 * some other model should not silently become the standing choice.
 */
watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    useOllamaModels().ensureModelsLoaded()
    instruction.value = ''
    remember.value = false
    const saved = String(settingsStore.get('artifacts.refineExecutor') ?? '')
    executorId.value = executorOption(saved)?.id ?? EXECUTOR_IDS.LOCAL_AGENT
    agentId.value = String(settingsStore.get('artifacts.refineAgent') ?? '')
  },
  { immediate: true }
)

const executorItems = EXECUTOR_OPTIONS.map((o) => ({
  label: o.label,
  value: o.id,
  description: o.description
}))

const selectedExecutor = computed(() => executorOption(executorId.value))

const executorHint = computed(() => {
  const option = selectedExecutor.value
  if (!option) return ''
  return option.locality === 'cloud'
    ? `${option.description} · runs off-machine`
    : option.description
})

const agentHint = computed(() => selectedExecutor.value?.agentIdHint ?? 'optional')

/** Delegate ids are `<brand>:<model>` — the shape resolveDelegateModel expects. */
const delegateItems = computed(() => [
  {
    label: 'Delegator default',
    description: 'Use the default delegate from Settings → Delegation',
    icon: 'i-tabler-sparkles',
    value: NONE
  },
  ...agents.value
    .filter((a) => a.brand === 'ollama' || a.brand === 'claude')
    .map((a) => {
      const available = isAgentAvailable(a)
      const brand = a.brand === 'ollama' ? 'Ollama' : 'Claude'
      return {
        label: a.label,
        description: `${brand} · ${a.model}${available ? '' : ' · not installed'}`,
        icon: a.icon,
        value: `${a.brand}:${a.model}`,
        disabled: !available
      }
    })
])

const delegateId = computed({
  get: () => agentId.value || NONE,
  set: (v: string) => {
    agentId.value = v === NONE ? '' : v
  }
})

/** Only the executors that take a model carry one — Codex cloud takes none. */
const effectiveAgentId = computed(() =>
  executorId.value === EXECUTOR_IDS.CODEX_CLOUD ? '' : agentId.value.trim()
)

function submit(): void {
  const text = instruction.value.trim()
  if (!text || props.submitting) return

  if (remember.value) {
    settingsStore.set('artifacts.refineExecutor', executorId.value)
    settingsStore.set('artifacts.refineAgent', effectiveAgentId.value)
  }

  emit('submit', {
    instruction: text,
    executorId: executorId.value,
    ...(effectiveAgentId.value ? { agentId: effectiveAgentId.value } : {})
  })
}
</script>
