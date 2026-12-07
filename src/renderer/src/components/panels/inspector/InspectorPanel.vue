<template>
  <!-- Dockview mounts panels outside the app's provider tree (see DockviewProviders). -->
  <DockviewProviders>
    <div class="flex h-full min-h-0 flex-col bg-default">
      <div class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-1.5">
        <USelectMenu
          v-if="types.length"
          :model-value="type?.id"
          :items="typeItems"
          value-key="value"
          size="xs"
          placeholder="Choose a type…"
          class="w-48"
          @update:model-value="pickType"
        />
        <UTabs
          v-if="type"
          :model-value="shownView"
          :items="viewItems"
          :content="false"
          size="xs"
          variant="pill"
          @update:model-value="setView"
        />
        <UTooltip
          v-if="type && !type.writable"
          :text="type.readOnlyReason ?? 'This type is read-only.'"
        >
          <UBadge
            color="neutral"
            variant="subtle"
            size="sm"
            icon="i-lucide-lock"
            label="Read-only"
          />
        </UTooltip>
        <UTooltip
          v-if="type && canCustomize"
          text="Customize view: make a widget of this view to change"
          class="ml-auto"
        >
          <UButton
            icon="i-lucide-puzzle"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Customize view"
            @click="customize"
          />
        </UTooltip>
        <UTooltip
          text="Re-read the model"
          :class="type && canCustomize ? undefined : 'ml-auto'"
        >
          <UButton
            icon="i-lucide-refresh-cw"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Re-read the model"
            :loading="model.loading.value"
            @click="refresh"
          />
        </UTooltip>
      </div>

      <UAlert
        v-if="diagnostics.length"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="type ? `${type.label} has problems` : 'model.json has problems'"
        :description="diagnostics.join('\n')"
        :ui="{ description: 'whitespace-pre-line' }"
        class="shrink-0 rounded-none"
      />

      <div class="min-h-0 flex-1">
        <UEmpty
          v-if="model.error.value"
          icon="i-lucide-database-zap"
          title="Couldn't read the project model"
          :description="model.error.value"
          :actions="[{ label: 'Try again', color: 'neutral', variant: 'subtle', onClick: refresh }]"
          variant="naked"
          class="h-full"
        />
        <div
          v-else-if="!model.state.value"
          class="flex flex-col gap-2 p-3"
        >
          <USkeleton
            v-for="n in 6"
            :key="n"
            class="h-7 w-full"
          />
        </div>
        <UEmpty
          v-else-if="!types.length"
          icon="i-lucide-table-properties"
          title="No project model"
          description="Declare your data types in .kleron/model.json to browse and edit them here."
          variant="naked"
          class="h-full"
        />
        <UEmpty
          v-else-if="current.typeId && !type"
          icon="i-lucide-circle-help"
          :title="`No type “${current.typeId}”`"
          description="It isn't in model.json any more. Pick another type."
          :actions="[
            {
              label: 'Choose a type',
              color: 'neutral',
              variant: 'subtle',
              onClick: () => pickType(undefined)
            }
          ]"
          variant="naked"
          class="h-full"
        />
        <div
          v-else-if="!type"
          class="flex flex-col gap-1 p-3"
        >
          <p class="type-supporting mb-1 text-muted">Choose a type to inspect</p>
          <UButton
            v-for="t in types"
            :key="t.id"
            :label="t.label"
            :trailing-icon="t.writable ? undefined : 'i-lucide-lock'"
            icon="i-lucide-table"
            color="neutral"
            variant="ghost"
            class="justify-start"
            @click="pickType(t.id)"
          />
          <p
            v-if="!model.state.value.declared"
            class="type-supporting mt-2 text-muted"
          >
            Declare your own types in .kleron/model.json to inspect them here too.
          </p>
        </div>
        <InspectorForm
          v-else-if="shownView === 'form' && current.recordId"
          :type="type"
          :record-id="current.recordId"
          :space-id="spaceId"
          :panel-id="panelId"
          :changes="changes"
          :back-label="viewItems.find((v) => v.value === lastListView)?.label ?? 'Table'"
          @back="setView(lastListView)"
        />
        <InspectorTree
          v-else-if="shownView === 'tree' && parentField"
          :type="type"
          :parent-field="parentField"
          :space-id="spaceId"
          :panel-id="panelId"
          :selected-id="current.recordId"
          :changes="changes"
          @select="select"
          @open="openRecord"
        />
        <InspectorTimeline
          v-else-if="shownView === 'timeline' && timeline.length"
          :type="type"
          :fields="timeline"
          :space-id="spaceId"
          :panel-id="panelId"
          :selected-id="current.recordId"
          :changes="changes"
          @select="select"
          @open="openRecord"
        />
        <InspectorTable
          v-else
          :type="type"
          :space-id="spaceId"
          :panel-id="panelId"
          :selected-id="current.recordId"
          :changes="changes"
          @select="select"
          @open="openRecord"
        />
      </div>
    </div>
  </DockviewProviders>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { DockviewPanelApi } from 'dockview-core'
import type { ModelChange, ModelRecord } from '@shared/projectModel'
import { useProjectModel } from '@renderer/composables/useProjectModel'
import {
  inspectorTitle,
  readInspectorParams,
  type InspectorParams,
  type InspectorView
} from '@renderer/composables/useInspectorPanel'
import { useSpaceGrid } from '@renderer/composables/spaceGrids'
import { shownSpaceId } from '@renderer/composables/spaceScope'
import { templateForView, useWidgetCreation } from '@renderer/composables/useWidgetCreation'
import { useLayoutStore } from '@renderer/stores/layout'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { buildEntityCard } from '@renderer/utils/entityContextCard'
import { timelineFields, treeParentField } from '@renderer/utils/inspectorSchema'
import DockviewProviders from '../DockviewProviders.vue'
import InspectorTable from './InspectorTable.vue'
import InspectorForm from './InspectorForm.vue'
import InspectorTree from './InspectorTree.vue'
import InspectorTimeline from './InspectorTimeline.vue'

const props = defineProps<{
  params: {
    api?: DockviewPanelApi
    params: Record<string, unknown>
  }
}>()

// The grid's own space; a pop-out (no grid) shows the space main shows.
const grid = useSpaceGrid()
const spaceId = computed(() => grid?.spaceId ?? shownSpaceId.value)
const panelId = computed(() => props.params?.api?.id ?? 'inspector')

// The params are the panel's whole state (W7). Docked, they round-trip through
// Dockview, so the layout snapshot keeps them; a pop-out keeps them locally.
const current = ref<InspectorParams>(readInspectorParams(props.params?.params))
watch(
  () => props.params?.params,
  (raw) => {
    current.value = readInspectorParams(raw)
  }
)

function setParams(patch: Partial<InspectorParams>): void {
  const next = readInspectorParams({ ...current.value, ...patch })
  current.value = next
  const api = props.params?.api
  if (api) api.updateParameters({ ...(props.params.params ?? {}), ...next })
}

const typeId = computed(() => current.value.typeId)

/** The latest `model:changed` batch for the shown type; children re-read on a new `seq`. */
const changes = shallowRef<{ seq: number; changes: ModelChange[] } | null>(null)
let seq = 0

const model = useProjectModel(
  () => spaceId.value,
  typeId,
  (batch) => {
    // An inspector open on a renamed record follows it (§7.2).
    const rename = batch
      .flatMap((c) => c.renames ?? [])
      .find((r) => r.from === current.value.recordId)
    if (rename) setParams({ recordId: rename.to })
    changes.value = { seq: ++seq, changes: batch }
  }
)

const types = computed(() => model.state.value?.types ?? [])
const type = computed(() => model.typeById(current.value.typeId))
const diagnostics = computed(() =>
  type.value ? type.value.diagnostics : (model.state.value?.diagnostics ?? [])
)

const typeItems = computed(() =>
  types.value.map((t) => ({
    label: t.label,
    value: t.id,
    icon: t.writable ? 'i-lucide-table' : 'i-lucide-lock'
  }))
)

// Tree needs a parent field, timeline a date or order field (§4.2).
const parentField = computed(() => (type.value ? treeParentField(type.value) : undefined))
const timeline = computed(() => (type.value ? timelineFields(type.value) : []))

/** The view on screen: a saved view the type no longer supports shows the table. */
const shownView = computed<InspectorView>(() => {
  const view = current.value.view
  if (view === 'tree' && !parentField.value) return 'table'
  if (view === 'timeline' && !timeline.value.length) return 'table'
  return view
})

/** Where the form's Back goes: the list view it was opened from. */
const lastListView = ref<InspectorView>('table')
watch(
  shownView,
  (view) => {
    if (view !== 'form') lastListView.value = view
  },
  { immediate: true }
)

const viewItems = computed(() => [
  { label: 'Table', value: 'table', icon: 'i-lucide-table' },
  ...(parentField.value ? [{ label: 'Tree', value: 'tree', icon: 'i-lucide-list-tree' }] : []),
  ...(timeline.value.length
    ? [{ label: 'Timeline', value: 'timeline', icon: 'i-lucide-calendar-range' }]
    : []),
  {
    label: 'Form',
    value: 'form',
    icon: 'i-lucide-square-pen',
    disabled: !current.value.recordId
  }
])

// The tab says what it shows.
watch(
  () => type.value?.label,
  (label) => props.params?.api?.setTitle(inspectorTitle(label)),
  { immediate: true }
)

function pickType(id: string | undefined): void {
  setParams({ typeId: id, recordId: undefined, view: 'table' })
}

function setView(view: string | number): void {
  setParams({ view: view as InspectorView })
}

const selected = shallowRef<ModelRecord | null>(null)

function select(record: ModelRecord): void {
  selected.value = record
  setParams({ recordId: record.ref.recordId })
}

function openRecord(record: ModelRecord): void {
  selected.value = record
  setParams({ recordId: record.ref.recordId, view: 'form' })
}

// §4.6 item 2: eject this view into a project widget wired to the type.
const layout = useLayoutStore()
const canCustomize = computed(() => layout.isPanelAvailable('widget'))
const { startWidgetCreation } = useWidgetCreation()

function customize(): void {
  const shown = type.value
  if (!shown) return
  void startWidgetCreation({
    template: templateForView(shownView.value === 'form' ? lastListView.value : shownView.value),
    typeId: shown.id,
    customize: true,
    name: `${shown.label} view`,
    scope: 'project',
    spaceId: spaceId.value ?? undefined,
    beside: panelId.value
  })
}

function refresh(): void {
  void model.reload().then(() => {
    changes.value = { seq: ++seq, changes: [] }
  })
}

// "Pin selection" turns the selected row into an `entity` card (W6).
const contextCards = useContextCardsStore()
contextCards.registerSelectionProvider(panelId.value, () => {
  const t = type.value
  const record = selected.value
  if (!t || !record || record.ref.recordId !== current.value.recordId) return null
  return buildEntityCard(record, t, panelId.value)
})
onBeforeUnmount(() => contextCards.unregisterSelectionProvider(panelId.value))
</script>
