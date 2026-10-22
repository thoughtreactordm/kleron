<template>
  <div class="space-y-4 border-t border-default pt-4">
    <p class="type-section-label text-muted">This project</p>
    <UFormField
      label="Override global defaults"
      :description="overrideDescription"
    >
      <USwitch
        v-model="overrideEnabled"
        :disabled="hydrating || !canToggleOverride"
      />
    </UFormField>

    <template v-if="overrideEnabled">
      <UFormField
        :label="label('workstreams.typeName')"
        description="Noun for this project only."
      >
        <UInput
          v-model="draft.typeName"
          :disabled="!canEditOverride"
          class="w-48"
        />
      </UFormField>
      <UFormField
        :label="label('workstreams.typeInitial')"
        description="Prefix for this project's generated tags."
      >
        <UInput
          v-model="draft.typeInitial"
          :disabled="!canEditOverride"
          class="w-24"
        />
      </UFormField>
      <UFormField
        :label="label('workstreams.numberingModel')"
        description="Suffix style for this project's tags."
      >
        <USelectMenu
          v-model="draft.numberingModel"
          :items="projectNumberingItems"
          value-key="value"
          :search-input="false"
          :disabled="!canEditOverride"
          class="w-48"
        />
      </UFormField>
      <UFormField
        :label="label('workstreams.forceAssignment')"
        description="Require a workstream on every card in this project."
      >
        <USwitch
          v-model="draft.forceAssignment"
          :disabled="!canEditOverride"
        />
      </UFormField>
    </template>

    <div class="flex justify-end">
      <UButton
        size="xs"
        label="Save project configuration"
        :disabled="!canSave"
        :loading="saving"
        @click="requestSave"
      />
    </div>

    <UModal
      :open="confirmClear"
      title="Clear project override?"
      @update:open="onConfirmOpen"
    >
      <template #body>
        <p class="text-sm text-default">
          This project will use the global defaults again. The override stored in
          .kleron/workstreams.json will be removed. Workstreams and cards stay as they are.
        </p>
      </template>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <UButton
            variant="ghost"
            color="neutral"
            label="Keep override"
            @click="cancelClear"
          />
          <UButton
            color="error"
            label="Clear override"
            :loading="saving"
            @click="confirmClearAndSave"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
/**
 * The open project's workstream type override (.kleron/workstreams.json),
 * shown under the global defaults in Settings → Kanban → Workstreams.
 * The switch does not write on its own: Save persists it, and clearing an
 * active override asks for confirmation first.
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import type { WorkstreamConfig } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useAppStore } from '@renderer/stores/app'
import { useSettingsFields } from '@renderer/composables/useSettingsFields'
import { numberingModelItems, reportWorkstreamError } from '@renderer/utils/workstreamLabel'

const props = defineProps<{
  filter?: Set<string> | null
}>()

const { label } = useSettingsFields(props)
const settingsStore = useSettingsStore()
const kanban = useKanbanStore()
const app = useAppStore()
const toast = useToast()

const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const projectOpen = computed(() => !!app.currentProject)
const allowProjectOverride = computed(() => settingsStore.get('workstreams.allowProjectOverride'))

function emptyConfig(): WorkstreamConfig {
  return {
    typeName: 'Workstream',
    typeInitial: 'W',
    numberingModel: 'alpha',
    forceAssignment: false
  }
}

const draft = reactive<WorkstreamConfig>(emptyConfig())
const baseline = reactive<WorkstreamConfig>(emptyConfig())
const projectNumberingItems = computed(() => numberingModelItems(draft.typeInitial))
const baselineActive = ref(false)
const overrideEnabled = ref(false)
const hydrating = ref(true)
const saving = ref(false)
const confirmClear = ref(false)
/** False while Save is closing the confirm modal, so that close is not a cancel. */
const acceptClear = ref(false)

function readPersisted(): WorkstreamConfig {
  const snap = kanban.workstreamSnapshot
  if (snap) return { ...snap.config }
  return {
    typeName: settingsStore.get('workstreams.typeName'),
    typeInitial: settingsStore.get('workstreams.typeInitial'),
    numberingModel: settingsStore.get('workstreams.numberingModel'),
    forceAssignment: settingsStore.get('workstreams.forceAssignment')
  }
}

function assignConfig(target: WorkstreamConfig, source: WorkstreamConfig): void {
  target.typeName = source.typeName
  target.typeInitial = source.typeInitial
  target.numberingModel = source.numberingModel
  target.forceAssignment = source.forceAssignment
}

function applyPersisted(): void {
  if (confirmClear.value) acceptClear.value = true
  confirmClear.value = false
  const active = kanban.workstreamSnapshot?.projectOverrideActive ?? false
  const config = readPersisted()
  baselineActive.value = active
  overrideEnabled.value = active
  assignConfig(baseline, config)
  assignConfig(draft, config)
}

const dirty = computed(() => {
  if (overrideEnabled.value !== baselineActive.value) return true
  if (!overrideEnabled.value) return false
  return (
    draft.typeName !== baseline.typeName ||
    draft.typeInitial !== baseline.typeInitial ||
    draft.numberingModel !== baseline.numberingModel ||
    draft.forceAssignment !== baseline.forceAssignment
  )
})

const canToggleOverride = computed(
  () => workstreamsEnabled.value && projectOpen.value && allowProjectOverride.value
)
const canEditOverride = computed(() => canToggleOverride.value && !hydrating.value)
const canSave = computed(
  () => dirty.value && canEditOverride.value && !saving.value && !confirmClear.value
)

const overrideDescription = computed(() => {
  if (!workstreamsEnabled.value) return 'Turn on Workstreams to override the type for a project.'
  if (!projectOpen.value) return 'Open a project to override these defaults for that project.'
  if (!allowProjectOverride.value) {
    return 'Project overrides are off. Turn Allow Project Override on to use a per-project type.'
  }
  if (baselineActive.value && !overrideEnabled.value) {
    return 'Saving removes this project override. You will be asked to confirm first.'
  }
  if (overrideEnabled.value) {
    return 'These values apply to the open project only. Nothing is written until you save.'
  }
  return 'Turn on to set a type name, prefix, and numbering model for the open project, then save.'
})

async function hydrateForCurrentProject(): Promise<void> {
  hydrating.value = true
  try {
    if (app.currentProject) await kanban.loadWorkstreams()
    applyPersisted()
  } finally {
    hydrating.value = false
  }
}

onMounted(() => {
  void hydrateForCurrentProject()
})

watch(
  () => app.currentProject?.path ?? null,
  (path, previous) => {
    if (previous === undefined || path === previous) return
    void hydrateForCurrentProject()
  }
)

watch(
  () =>
    [
      kanban.workstreamSnapshot?.projectOverrideActive ?? false,
      kanban.workstreamConfig.typeName,
      kanban.workstreamConfig.typeInitial,
      kanban.workstreamConfig.numberingModel,
      kanban.workstreamConfig.forceAssignment
    ] as const,
  () => {
    if (hydrating.value || dirty.value) return
    applyPersisted()
  }
)

watch(canToggleOverride, (ok) => {
  if (!ok && !hydrating.value) applyPersisted()
})

function onConfirmOpen(open: boolean): void {
  if (open) return
  if (acceptClear.value) {
    acceptClear.value = false
    return
  }
  cancelClear()
}

function cancelClear(): void {
  confirmClear.value = false
  overrideEnabled.value = baselineActive.value
}

function requestSave(): void {
  if (!canSave.value) return
  if (baselineActive.value && !overrideEnabled.value) {
    confirmClear.value = true
    return
  }
  void saveOverride()
}

function confirmClearAndSave(): void {
  acceptClear.value = true
  confirmClear.value = false
  void saveOverride()
}

async function saveOverride(): Promise<void> {
  if (saving.value || !canEditOverride.value) return
  const clearing = !overrideEnabled.value
  saving.value = true
  try {
    if (clearing) {
      await window.api.workstreamSetProjectConfig(null)
    } else {
      await window.api.workstreamSetProjectConfig({
        typeName: draft.typeName.trim() || 'Workstream',
        typeInitial: draft.typeInitial.trim() || 'W',
        numberingModel: draft.numberingModel,
        forceAssignment: draft.forceAssignment
      })
    }
    await kanban.loadWorkstreams()
    applyPersisted()
    toast.add({
      title: clearing ? 'Project override cleared' : 'Project configuration saved',
      icon: 'i-lucide-check',
      color: 'success'
    })
  } catch (error) {
    reportWorkstreamError(
      'Could not save project configuration',
      error,
      'The previous override is unchanged. Try again.'
    )
  } finally {
    saving.value = false
  }
}
</script>
