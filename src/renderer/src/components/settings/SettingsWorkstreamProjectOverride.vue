<template>
  <div class="border-t border-default pt-4 space-y-4">
    <div class="flex items-end justify-between gap-4">
      <div>
        <div class="flex items-center gap-2">
          <p class="type-section-label">This project</p>
          <UBadge
            v-if="projectName"
            :label="projectName"
            icon="i-lucide-folder"
            variant="subtle"
            color="neutral"
            size="sm"
          />
        </div>
        <p class="text-xs text-muted mt-0.5">
          {{
            changedCount
              ? `${changedCount} changed for this project · saved to .kleron/workstreams.json`
              : 'Uses the values above. Change one to set it for this project only.'
          }}
        </p>
      </div>
      <UButton
        v-if="changedCount"
        label="Reset all"
        icon="i-lucide-rotate-ccw"
        variant="ghost"
        color="neutral"
        size="sm"
        :disabled="resetting"
        @click="confirmReset = true"
      />
    </div>

    <OverrideField
      label="Type name"
      source="Global"
      :inherited="globalConfig.typeName"
      :overridden="projectOverrides.typeName !== undefined"
      :error="fieldErrors.typeName"
      @revert="revertField('typeName')"
    >
      <UInput
        :model-value="textInputs.typeName"
        :placeholder="globalConfig.typeName"
        class="w-48"
        @update:model-value="onTextInput('typeName', String($event))"
        @blur="onTextBlur('typeName')"
      />
    </OverrideField>

    <OverrideField
      label="Tag initial"
      :description="`Tags here look like ${tagExample}.`"
      source="Global"
      :source-hint="typeInitialSourceHint"
      :inherited="globalConfig.typeInitial"
      :overridden="projectOverrides.typeInitial !== undefined"
      :error="fieldErrors.typeInitial"
      @revert="revertField('typeInitial')"
    >
      <div class="space-y-2">
        <UInput
          :model-value="textInputs.typeInitial"
          :placeholder="typeInitialPlaceholder"
          class="w-36"
          @update:model-value="onTextInput('typeInitial', String($event))"
          @blur="onTextBlur('typeInitial')"
        />
        <div
          v-if="prefixSuggestions.length > 0"
          class="flex flex-wrap items-center gap-1.5"
        >
          <span class="type-micro text-dimmed">Suggestions:</span>
          <UButton
            v-for="chip in prefixSuggestions"
            :key="chip"
            size="xs"
            :label="chip"
            :variant="effectiveInitial === chip ? 'soft' : 'outline'"
            :color="effectiveInitial === chip ? 'primary' : 'neutral'"
            @click="selectSuggestedInitial(chip)"
          />
        </div>
      </div>
    </OverrideField>

    <OverrideField
      v-slot="{ inherited }"
      label="Numbering"
      source="Global"
      :inherited="numberingLabel(globalConfig.numberingModel)"
      :overridden="projectOverrides.numberingModel !== undefined"
      :error="fieldErrors.numberingModel"
      @revert="revertField('numberingModel')"
    >
      <USelectMenu
        :model-value="effectiveNumbering"
        :items="projectNumberingItems"
        value-key="value"
        :search-input="false"
        :ui="{ value: inherited ? 'text-muted' : undefined }"
        class="w-56"
        @update:model-value="onSelectNumbering($event as WorkstreamNumberingModel)"
      />
    </OverrideField>

    <OverrideField
      label="Require a workstream"
      source="Global"
      :inherited="globalConfig.forceAssignment ? 'on' : 'off'"
      :overridden="projectOverrides.forceAssignment !== undefined"
      :error="fieldErrors.forceAssignment"
      @revert="revertField('forceAssignment')"
    >
      <USwitch
        :model-value="effectiveForce"
        @update:model-value="onToggleForce($event)"
      />
    </OverrideField>

    <!-- Bulk reset confirms (rewrites the project's whole override), unlike single ↺ (OV5). -->
    <UModal
      v-model:open="confirmReset"
      title="Reset this project to the global values?"
      :description="resetModalDescription"
    >
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            label="Cancel"
            variant="ghost"
            color="neutral"
            :disabled="resetting"
            @click="confirmReset = false"
          />
          <UButton
            label="Reset all"
            color="error"
            :loading="resetting"
            @click="confirmResetAll"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
/**
 * Per-project workstream overrides (.kleron/workstreams.json) under Settings →
 * Kanban → Workstreams (spec-settings-overrides OV5–OV7).
 *
 * Each field overrides and saves on its own (text fields with a short debounce).
 * Setting a field to the global value or clearing it drops that override so
 * future global changes flow through. A single row's ↺ reverts immediately;
 * "Reset all" asks for confirmation first.
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { WorkstreamConfig, WorkstreamNumberingModel } from '@shared/kanban'
import {
  deriveWorkstreamPrefix,
  suggestWorkstreamPrefixes,
  validateWorkstreamTextOverride,
  type WorkstreamTextOverrideField
} from '@shared/workstreamConfig'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { numberingModelItems, reportWorkstreamError } from '@renderer/utils/workstreamLabel'
import OverrideField from './OverrideField.vue'

const TEXT_SAVE_DEBOUNCE_MS = 300

const settingsStore = useSettingsStore()
const kanban = useKanbanStore()
const app = useAppStore()
const toast = useToast()

const projectName = computed(() => app.currentProject?.name ?? '')
const rawGlobalTypeInitial = computed(() =>
  (settingsStore.get('workstreams.typeInitial') as string).trim()
)
const isGlobalAutoTypeInitial = computed(() => rawGlobalTypeInitial.value === '')
const derivedPrefix = computed(() => deriveWorkstreamPrefix(projectName.value))
const prefixSuggestions = computed(() => suggestWorkstreamPrefixes(projectName.value))

const globalConfig = computed<WorkstreamConfig>(() => ({
  typeName: settingsStore.get('workstreams.typeName') as string,
  typeInitial: rawGlobalTypeInitial.value || derivedPrefix.value,
  numberingModel: settingsStore.get('workstreams.numberingModel') as WorkstreamNumberingModel,
  forceAssignment: settingsStore.get('workstreams.forceAssignment') as boolean
}))

const typeInitialPlaceholder = computed(() =>
  isGlobalAutoTypeInitial.value
    ? `Auto (${globalConfig.value.typeInitial})`
    : globalConfig.value.typeInitial
)

const typeInitialSourceHint = computed(() =>
  isGlobalAutoTypeInitial.value
    ? `Auto-derived from ${projectName.value || 'this project'} (${globalConfig.value.typeInitial}). Type a prefix or pick a suggestion to override.`
    : undefined
)

const projectOverrides = ref<Partial<WorkstreamConfig>>({})
const textInputs = reactive<Record<WorkstreamTextOverrideField, string>>({
  typeName: '',
  typeInitial: ''
})
const fieldErrors = reactive<Partial<Record<keyof WorkstreamConfig, string>>>({})
const confirmReset = ref(false)
const resetting = ref(false)

const pendingTimers: Partial<Record<WorkstreamTextOverrideField, ReturnType<typeof setTimeout>>> =
  {}
let writeChain: Promise<void> = Promise.resolve()

const changedCount = computed(() => Object.keys(projectOverrides.value).length)

const effectiveInitial = computed(() => {
  const typed = textInputs.typeInitial.trim()
  if (typed && !fieldErrors.typeInitial) return typed
  return projectOverrides.value.typeInitial ?? globalConfig.value.typeInitial
})

const effectiveNumbering = computed<WorkstreamNumberingModel>(
  () => projectOverrides.value.numberingModel ?? globalConfig.value.numberingModel
)

const effectiveForce = computed<boolean>(
  () => projectOverrides.value.forceAssignment ?? globalConfig.value.forceAssignment
)

const projectNumberingItems = computed(() => numberingModelItems(effectiveInitial.value))

const tagExample = computed(() => {
  const i = effectiveInitial.value.trim() || 'W'
  const n = effectiveNumbering.value
  return n === 'alpha' ? `${i}A, ${i}B` : n === 'integer' ? `${i}1, ${i}2` : `${i}1, ${i}2.4`
})

const resetModalDescription = computed(() => {
  const n = changedCount.value
  const countText = n === 1 ? '1 project value' : `all ${n} project values`
  return `Removes ${countText} from .kleron/workstreams.json. New tags and numbering follow the global settings; existing workstreams and cards keep their tags.`
})

function numberingLabel(model: WorkstreamNumberingModel): string {
  return model === 'alpha' ? 'Alpha' : model === 'integer' ? 'Integer' : 'Decimal'
}

function clearTimer(field: WorkstreamTextOverrideField): void {
  const timer = pendingTimers[field]
  if (timer) {
    clearTimeout(timer)
    delete pendingTimers[field]
  }
}

function clearAllTimers(): void {
  clearTimer('typeName')
  clearTimer('typeInitial')
}

function clearAllErrors(): void {
  fieldErrors.typeName = undefined
  fieldErrors.typeInitial = undefined
  fieldErrors.numberingModel = undefined
  fieldErrors.forceAssignment = undefined
}

function syncFromSnapshot(forceText: boolean): void {
  const stored = kanban.workstreamSnapshot?.projectConfig ?? {}
  const next: Partial<WorkstreamConfig> = { ...stored }

  // Keep any locally queued text overrides intact while their debounce is pending.
  if (!forceText) {
    for (const field of ['typeName', 'typeInitial'] as const) {
      if (pendingTimers[field]) {
        if (projectOverrides.value[field] !== undefined) {
          next[field] = projectOverrides.value[field]
        } else {
          delete next[field]
        }
      }
    }
  }

  projectOverrides.value = next

  for (const field of ['typeName', 'typeInitial'] as const) {
    if (forceText || (!pendingTimers[field] && !fieldErrors[field])) {
      textInputs[field] = next[field] ?? ''
    }
  }
}

function overridesEqual(a: Partial<WorkstreamConfig>, b: Partial<WorkstreamConfig>): boolean {
  return (
    a.typeName === b.typeName &&
    a.typeInitial === b.typeInitial &&
    a.numberingModel === b.numberingModel &&
    a.forceAssignment === b.forceAssignment
  )
}

function queueSave(next: Partial<WorkstreamConfig>, errorField?: keyof WorkstreamConfig): void {
  const payload = Object.keys(next).length > 0 ? { ...next } : null
  const targetProject = app.currentProject?.path ?? null
  writeChain = writeChain.then(async () => {
    if (!targetProject || app.currentProject?.path !== targetProject) return
    const persisted = kanban.workstreamSnapshot?.projectConfig ?? {}
    if (overridesEqual(persisted, next)) {
      if (errorField) fieldErrors[errorField] = undefined
      return
    }
    try {
      await window.api.workstreamSetProjectConfig(payload)
      if (errorField) fieldErrors[errorField] = undefined
      await kanban.loadWorkstreams()
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      if (errorField) fieldErrors[errorField] = msg || 'Could not save override.'
      reportWorkstreamError(
        'Could not save project override',
        error,
        'The previous override is unchanged. Try again.'
      )
      await kanban.loadWorkstreams()
      syncFromSnapshot(true)
    }
  })
}

function updateOverrideField<K extends keyof WorkstreamConfig>(
  key: K,
  value: WorkstreamConfig[K] | undefined,
  saveNow: boolean
): void {
  const next: Partial<WorkstreamConfig> = { ...projectOverrides.value }
  if (value === undefined) delete next[key]
  else next[key] = value
  projectOverrides.value = next
  if (saveNow) queueSave(next, key)
}

function onTextInput(field: WorkstreamTextOverrideField, raw: string): void {
  // OV7: tag initial trims on input; typeName preserves spaces while typing.
  const displayValue = field === 'typeInitial' ? raw.trim() : raw
  textInputs[field] = displayValue

  const res = validateWorkstreamTextOverride(field, displayValue, globalConfig.value[field])
  fieldErrors[field] = res.error

  clearTimer(field)

  if (res.error) {
    // Do not persist an invalid value; blur or clear will resolve it.
    return
  }

  updateOverrideField(field, res.value, false)
  pendingTimers[field] = setTimeout(() => {
    delete pendingTimers[field]
    if (res.reset) textInputs[field] = ''
    queueSave(projectOverrides.value, field)
  }, TEXT_SAVE_DEBOUNCE_MS)
}

function onTextBlur(field: WorkstreamTextOverrideField): void {
  const hadTimer = Boolean(pendingTimers[field])
  clearTimer(field)

  const res = validateWorkstreamTextOverride(field, textInputs[field], globalConfig.value[field])
  if (res.error) {
    if (res.reset) {
      // OV7: whitespace-only typeName resets to global on blur.
      fieldErrors[field] = undefined
      textInputs[field] = ''
      if (projectOverrides.value[field] !== undefined || hadTimer) {
        updateOverrideField(field, undefined, true)
      }
    }
    return
  }

  fieldErrors[field] = undefined
  textInputs[field] = res.value ?? ''
  if (hadTimer || projectOverrides.value[field] !== res.value) {
    updateOverrideField(field, res.value, true)
  }
}

function selectSuggestedInitial(chip: string): void {
  clearTimer('typeInitial')
  const res = validateWorkstreamTextOverride('typeInitial', chip, globalConfig.value.typeInitial)
  fieldErrors.typeInitial = res.error
  if (res.error) return
  textInputs.typeInitial = res.value ?? ''
  updateOverrideField('typeInitial', res.value, true)
}

function onSelectNumbering(value: WorkstreamNumberingModel): void {
  fieldErrors.numberingModel = undefined
  const stored = value === globalConfig.value.numberingModel ? undefined : value
  updateOverrideField('numberingModel', stored, true)
}

function onToggleForce(value: boolean): void {
  fieldErrors.forceAssignment = undefined
  const stored = value === globalConfig.value.forceAssignment ? undefined : value
  updateOverrideField('forceAssignment', stored, true)
}

function revertField(field: keyof WorkstreamConfig): void {
  if (field === 'typeName' || field === 'typeInitial') {
    clearTimer(field)
    textInputs[field] = ''
  }
  fieldErrors[field] = undefined
  updateOverrideField(field, undefined, true)
}

async function confirmResetAll(): Promise<void> {
  if (resetting.value) return
  clearAllTimers()
  resetting.value = true
  try {
    await window.api.workstreamSetProjectConfig(null)
    clearAllErrors()
    projectOverrides.value = {}
    textInputs.typeName = ''
    textInputs.typeInitial = ''
    confirmReset.value = false
    await kanban.loadWorkstreams()
    toast.add({
      title: 'This project uses the global values again',
      icon: 'i-lucide-rotate-ccw',
      color: 'success'
    })
  } catch (error) {
    reportWorkstreamError(
      'Could not reset project overrides',
      error,
      'The previous overrides are unchanged. Try again.'
    )
  } finally {
    resetting.value = false
  }
}

async function hydrateForCurrentProject(): Promise<void> {
  clearAllTimers()
  clearAllErrors()
  confirmReset.value = false
  if (app.currentProject) await kanban.loadWorkstreams()
  syncFromSnapshot(true)
}

onMounted(() => {
  void hydrateForCurrentProject()
})

onBeforeUnmount(() => {
  let needsFlush = false
  for (const field of ['typeName', 'typeInitial'] as const) {
    if (pendingTimers[field]) {
      clearTimer(field)
      needsFlush = true
    } else if (fieldErrors[field]) {
      const res = validateWorkstreamTextOverride(
        field,
        textInputs[field],
        globalConfig.value[field]
      )
      if (res.reset && projectOverrides.value[field] !== undefined) {
        const next: Partial<WorkstreamConfig> = { ...projectOverrides.value }
        delete next[field]
        projectOverrides.value = next
        needsFlush = true
      }
    }
  }
  if (needsFlush) queueSave(projectOverrides.value)
})

watch(
  () => app.currentProject?.path ?? null,
  (path, previous) => {
    if (previous === undefined || path === previous) return
    void hydrateForCurrentProject()
  }
)

watch(
  () => kanban.workstreamSnapshot?.projectConfig,
  () => {
    syncFromSnapshot(false)
  },
  { deep: true }
)
</script>
