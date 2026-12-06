<template>
  <div class="flex h-full min-h-0 flex-col">
    <!-- Changed underneath the user: the Prose agent-edit prompt (ProseDiskAlert). -->
    <UAlert
      v-if="conflict"
      color="warning"
      variant="subtle"
      icon="i-lucide-file-diff"
      orientation="horizontal"
      title="Changed elsewhere"
      description="This record was edited outside the form while you had unsaved changes. Pick a version before saving."
      :actions="[
        { label: 'Keep mine', color: 'warning', size: 'xs', onClick: keepMine },
        {
          label: 'Take theirs',
          color: 'warning',
          variant: 'outline',
          size: 'xs',
          onClick: takeTheirs
        },
        { label: 'Compare', color: 'neutral', variant: 'ghost', size: 'xs', onClick: compare }
      ]"
      class="shrink-0 rounded-none"
    />
    <UAlert
      v-else-if="missing && record"
      color="error"
      variant="subtle"
      icon="i-lucide-file-x"
      orientation="horizontal"
      title="Deleted elsewhere"
      :description="
        type.writable
          ? 'The record is gone. Restore writes this form back as a new record.'
          : 'The record is gone.'
      "
      :actions="[
        ...(type.writable
          ? [{ label: 'Restore', color: 'error' as const, size: 'xs' as const, onClick: restore }]
          : []),
        {
          label: `Back to ${backLabel.toLowerCase()}`,
          color: 'error',
          variant: 'outline',
          size: 'xs',
          onClick: () => emit('back')
        }
      ]"
      class="shrink-0 rounded-none"
    />

    <div class="flex shrink-0 items-center gap-2 border-b border-default px-3 py-1.5">
      <UButton
        icon="i-lucide-arrow-left"
        size="xs"
        color="neutral"
        variant="ghost"
        :label="backLabel"
        @click="emit('back')"
      />
      <span
        v-if="record"
        class="type-label truncate"
        draggable="true"
        @dragstart="onDragStart"
      >
        {{ record.title }}
      </span>
      <UBadge
        v-if="dirty"
        color="warning"
        variant="subtle"
        size="sm"
        label="Unsaved"
      />
      <div class="ml-auto flex items-center gap-1">
        <UTooltip text="Add this record to the chat as context">
          <UButton
            icon="i-lucide-message-square-plus"
            size="xs"
            color="neutral"
            variant="ghost"
            aria-label="Add to chat"
            :disabled="!record"
            @click="addToChat"
          />
        </UTooltip>
        <UButton
          size="xs"
          color="neutral"
          variant="ghost"
          label="Revert"
          :disabled="!dirty || saving"
          @click="revert"
        />
        <UButton
          size="xs"
          label="Save"
          icon="i-lucide-save"
          :loading="saving"
          :disabled="!type.writable || !dirty || !!conflict || missing"
          @click="formRef?.submit()"
        />
      </div>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto p-3">
      <div
        v-if="loading && !record"
        class="flex flex-col gap-3"
      >
        <USkeleton
          v-for="n in 5"
          :key="n"
          class="h-9 w-full"
        />
      </div>
      <UEmpty
        v-else-if="!record"
        icon="i-lucide-file-question"
        title="Record not found"
        :description="`There is no ${type.label} with the id “${recordId}”.`"
        variant="naked"
        :actions="[
          {
            label: `Back to ${backLabel.toLowerCase()}`,
            color: 'neutral',
            variant: 'subtle',
            onClick: () => emit('back')
          }
        ]"
      />
      <UForm
        v-else
        ref="formRef"
        :state="state"
        :validate="validate"
        :transform="false"
        :disabled="!type.writable"
        class="flex flex-col gap-4"
        @submit="save"
      >
        <UAlert
          v-if="record.issues?.length"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="This record doesn't match its schema"
          :description="
            record.issues.map((i) => `${i.path || '(record)'}: ${i.message}`).join('\n')
          "
          :ui="{ description: 'whitespace-pre-line' }"
        />
        <InspectorField
          v-for="field in fields"
          :key="field.name"
          :field="field"
        />
      </UForm>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, provide, ref, shallowRef, watch } from 'vue'
import { z } from 'zod'
import type { FormError } from '@nuxt/ui'
import {
  BODY_FIELD,
  type ModelChange,
  type ModelRecord,
  type ModelType,
  type ModelWriteResult
} from '@shared/projectModel'
import type { SpaceId } from '@shared/spaces'
import { diffRecord, formFields } from '@renderer/utils/inspectorSchema'
import { buildEntityCard, setEntityDragData } from '@renderer/utils/entityContextCard'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useEditorPanel } from '@renderer/composables/useEditorPanel'
import { notifyError } from '@renderer/utils/notifyError'
import InspectorField from './InspectorField.vue'
import { INSPECTOR_FORM } from './inspectorForm'

const props = defineProps<{
  type: ModelType
  recordId: string
  spaceId: SpaceId | null
  panelId: string
  /** The latest changes to this type, bumped per `model:changed` push. */
  changes: { seq: number; changes: ModelChange[] } | null
  /** The list view Back returns to (Table, Tree, Timeline). */
  backLabel: string
}>()

const emit = defineEmits<{ back: [] }>()

const formRef = ref<{ submit: () => Promise<void> } | null>(null)
const record = shallowRef<ModelRecord | null>(null)
const state = ref<Record<string, unknown>>({})
const loading = ref(false)
const saving = ref(false)
/** The newer version on disk while the user has unsaved edits. */
const conflict = shallowRef<ModelRecord | null>(null)
/** The record was deleted while open. */
const missing = ref(false)

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const sig = (value: unknown): string => JSON.stringify(value)

const dirty = computed(() => !!record.value && sig(state.value) !== sig(record.value.data))
const fields = computed(() => formFields(props.type))

provide(INSPECTOR_FORM, {
  state,
  disabled: computed(() => !props.type.writable),
  rootSchema: () => props.type.schema,
  spaceId: () => props.spaceId
})

// The same conversion main validates writes with (§7.3). A schema zod can't
// convert loads the type read-only, so there is nothing to validate then.
const validator = computed(() => {
  try {
    return z.fromJSONSchema(props.type.schema as Parameters<typeof z.fromJSONSchema>[0])
  } catch {
    return null
  }
})

/** Schema errors by dotted path; `$body` sits outside the schema (§7.1). */
function validate(data: Partial<Record<string, unknown>>): FormError[] {
  if (!validator.value) return []
  const rest = { ...data }
  delete rest[BODY_FIELD]
  const result = validator.value.safeParse(rest)
  if (result.success) return []
  return result.error.issues.map((issue) => ({
    name: issue.path.map(String).join('.'),
    message: issue.message
  }))
}

function show(next: ModelRecord): void {
  record.value = next
  state.value = clone(next.data)
  conflict.value = null
  missing.value = false
}

async function fetchRecord(): Promise<ModelRecord | null> {
  return window.api.modelGet({
    typeId: props.type.id,
    recordId: props.recordId,
    spaceId: props.spaceId ?? ''
  })
}

/** Load the record. A rename keeps unsaved edits when only the id moved. */
async function load(): Promise<void> {
  loading.value = true
  try {
    const next = await fetchRecord()
    if (!next) {
      record.value = null
      return
    }
    if (dirty.value && record.value && sig(next.data) === sig(record.value.data)) {
      record.value = next
      return
    }
    show(next)
  } catch (error) {
    notifyError({ title: `Couldn't load ${props.type.label} “${props.recordId}”`, error })
  } finally {
    loading.value = false
  }
}

watch(() => [props.type.id, props.recordId], load, { immediate: true })

// Live updates: a clean form follows the disk; a dirty one asks (§4.2).
watch(
  () => props.changes?.seq,
  async () => {
    const changes = props.changes?.changes ?? []
    const touches =
      changes.length === 0 ||
      changes.some((c) => c.recordIds.length === 0 || c.recordIds.includes(props.recordId))
    if (!touches || !record.value) return
    let latest: ModelRecord | null
    try {
      latest = await fetchRecord()
    } catch {
      // A failed re-read keeps what is shown; the next change tries again.
      return
    }
    if (!latest) {
      missing.value = true
      return
    }
    missing.value = false
    if (sig(latest.data) === sig(record.value.data)) {
      record.value = latest
      return
    }
    if (!dirty.value) show(latest)
    else if (sig(latest.data) !== sig(state.value)) conflict.value = latest
    else show(latest)
  }
)

async function write(create = false): Promise<ModelWriteResult | null> {
  const base = record.value
  if (!base) return null
  const { patch, unset } = create
    ? { patch: clone(state.value), unset: [] }
    : diffRecord(base.data, state.value)
  saving.value = true
  try {
    // Cloned: the patch holds the form's reactive arrays, which IPC can't clone.
    return await window.api.modelWrite(clone({ ref: base.ref, patch, unset, create }))
  } catch (error) {
    notifyError({ title: `Couldn't save ${record.value?.title ?? props.recordId}`, error })
    return null
  } finally {
    saving.value = false
  }
}

function report(result: ModelWriteResult | null): void {
  if (!result) return
  if (result.ok) {
    show(result.record)
    return
  }
  const issues = result.issues?.map((i) => `${i.path || '(record)'}: ${i.message}`).join('; ')
  notifyError({
    title: `Couldn't save ${record.value?.title ?? props.recordId}`,
    description: issues ? `${result.error} ${issues}` : result.error
  })
}

async function save(): Promise<void> {
  if (!dirty.value || conflict.value) return
  report(await write())
}

/** Keep mine: diff against their version, so the write puts every one of my fields back. */
async function keepMine(): Promise<void> {
  if (!conflict.value) return
  record.value = conflict.value
  conflict.value = null
  if (dirty.value) report(await write())
}

function takeTheirs(): void {
  if (conflict.value) show(conflict.value)
}

/** Theirs on the left, mine on the right. Read-only: the choice is made here. */
function compare(): void {
  if (!conflict.value) return
  const source = props.type.source
  const path =
    source.kind === 'json-dir'
      ? `${source.path}/${props.recordId}.json`
      : `${props.type.id}/${props.recordId}.json`
  useEditorPanel().openDiff(
    path,
    JSON.stringify(conflict.value.data, null, 2),
    JSON.stringify(state.value, null, 2),
    { applyPath: null }
  )
}

async function restore(): Promise<void> {
  const result = await write(true)
  report(result)
}

function revert(): void {
  if (record.value) state.value = clone(record.value.data)
}

function onDragStart(event: DragEvent): void {
  if (record.value) setEntityDragData(event, record.value, props.type, props.panelId)
}

function addToChat(): void {
  if (record.value)
    useContextCardsStore().add(buildEntityCard(record.value, props.type, props.panelId))
}

defineExpose({ dirty })
</script>
