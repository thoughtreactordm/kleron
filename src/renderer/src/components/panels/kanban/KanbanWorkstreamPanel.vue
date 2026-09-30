<template>
  <div class="flex flex-col h-full">
    <div class="flex-1 min-h-0 overflow-y-auto p-3 space-y-4">
      <!-- ── Per-project config override ───────────────────────────────── -->
      <div class="rounded-lg ring-1 ring-default bg-elevated/40 p-3 space-y-3">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <p class="type-section-label text-muted">Project configuration</p>
            <p class="text-xs text-muted mt-0.5">
              {{
                overrideActive
                  ? 'This project overrides the global defaults.'
                  : 'Using global defaults.'
              }}
            </p>
          </div>
          <UTooltip
            :text="
              allowProjectOverride
                ? 'Override the global defaults for this project'
                : 'Project overrides are disabled in global settings'
            "
          >
            <USwitch
              :model-value="overrideActive"
              :disabled="!allowProjectOverride"
              @update:model-value="toggleOverride"
            />
          </UTooltip>
        </div>

        <div
          v-if="overrideActive"
          class="space-y-3"
        >
          <div class="grid grid-cols-2 gap-3">
            <UFormField label="Type Name">
              <UInput
                v-model="configDraft.typeName"
                class="w-full"
              />
            </UFormField>
            <UFormField label="Tag Prefix">
              <UInput
                v-model="configDraft.typeInitial"
                class="w-full"
              />
            </UFormField>
            <UFormField label="Numbering">
              <USelect
                v-model="configDraft.numberingModel"
                :items="NUMBERING_MODEL_ITEMS"
                value-key="value"
                class="w-full"
              />
            </UFormField>
            <UFormField
              label="Require Assignment"
              class="self-end"
            >
              <USwitch v-model="configDraft.forceAssignment" />
            </UFormField>
          </div>
          <div class="flex justify-end">
            <UButton
              size="xs"
              :disabled="!configDirty"
              label="Save configuration"
              @click="saveConfig"
            />
          </div>
        </div>
      </div>

      <!-- ── Workstream list ───────────────────────────────────────────── -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <p class="type-section-label text-muted">{{ pluralTypeName }}</p>
          <UButton
            v-if="formMode === 'closed'"
            size="xs"
            variant="soft"
            icon="i-lucide-plus"
            :label="`New ${configTypeName.toLowerCase()}`"
            @click="startCreate"
          />
        </div>

        <p
          v-if="workstreams.length === 0 && formMode === 'closed'"
          class="text-sm text-muted py-4 text-center"
        >
          No {{ pluralTypeName.toLowerCase() }} yet. Create one to start grouping cards.
        </p>

        <ul class="space-y-1.5">
          <li
            v-for="(ws, idx) in workstreams"
            :key="ws.tag"
            class="flex items-center gap-2 rounded-lg ring-1 ring-default bg-elevated/40 px-2.5 py-2"
          >
            <UBadge
              :color="workstreamBadgeColor(ws.color)"
              variant="subtle"
              :label="ws.tag"
              class="shrink-0 rounded-sm px-1.5 py-0.5 text-xs font-medium"
            />
            <div class="min-w-0 flex-1">
              <p class="text-sm text-default truncate">{{ ws.name }}</p>
              <p
                v-if="ws.description"
                class="text-xs text-muted truncate"
              >
                {{ ws.description }}
              </p>
            </div>
            <UBadge
              :label="`${countFor(ws.tag)} ${countFor(ws.tag) === 1 ? 'card' : 'cards'}`"
              color="neutral"
              variant="soft"
              size="sm"
              class="shrink-0"
            />
            <div class="flex items-center shrink-0">
              <UTooltip text="Move up">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-chevron-up"
                  :disabled="idx === 0"
                  @click="moveWorkstream(ws.tag, 'up')"
                />
              </UTooltip>
              <UTooltip text="Move down">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-chevron-down"
                  :disabled="idx === workstreams.length - 1"
                  @click="moveWorkstream(ws.tag, 'down')"
                />
              </UTooltip>
              <UTooltip text="Edit">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="neutral"
                  icon="i-lucide-pencil"
                  @click="startEdit(ws)"
                />
              </UTooltip>
              <UTooltip text="Delete">
                <UButton
                  size="xs"
                  variant="ghost"
                  color="error"
                  icon="i-lucide-trash-2"
                  @click="requestDelete(ws)"
                />
              </UTooltip>
            </div>
          </li>
        </ul>

        <!-- ── Create / edit form ──────────────────────────────────────── -->
        <div
          v-if="formMode !== 'closed'"
          class="rounded-lg ring-1 ring-default bg-elevated/40 p-3 space-y-3"
        >
          <p class="type-section-label text-muted">
            {{
              formMode === 'create' ? `New ${configTypeName.toLowerCase()}` : `Edit ${editingTag}`
            }}
          </p>
          <div class="grid grid-cols-2 gap-3">
            <UFormField
              label="Name"
              required
            >
              <UInput
                v-model="form.name"
                autofocus
                placeholder="e.g. Authentication"
                class="w-full"
              />
            </UFormField>
            <UFormField
              v-if="formMode === 'create'"
              label="Tag"
              :help="`Auto: ${nextTagPreview}`"
            >
              <UInput
                v-model="form.tag"
                :placeholder="nextTagPreview"
                class="w-full"
              />
            </UFormField>
          </div>
          <UFormField label="Description">
            <UTextarea
              v-model="form.description"
              :rows="2"
              autoresize
              placeholder="What this covers (optional)"
              class="w-full"
            />
          </UFormField>
          <UFormField label="Color">
            <div class="flex flex-wrap items-center gap-1.5">
              <UTooltip text="No color">
                <button
                  type="button"
                  class="size-6 rounded-full ring-2 flex items-center justify-center transition"
                  :class="
                    form.color === ''
                      ? 'ring-inverted bg-elevated'
                      : 'ring-default bg-elevated hover:ring-inverted/60'
                  "
                  aria-label="No color"
                  :aria-pressed="form.color === ''"
                  @click="form.color = ''"
                >
                  <UIcon
                    name="i-lucide-ban"
                    class="size-3.5 text-muted"
                  />
                </button>
              </UTooltip>
              <UTooltip
                v-for="color in WORKSTREAM_COLORS"
                :key="color"
                :text="color"
              >
                <button
                  type="button"
                  class="size-6 rounded-full ring-2 transition"
                  :style="workstreamDotStyle(color)"
                  :class="
                    form.color === color
                      ? 'ring-inverted'
                      : 'ring-transparent hover:ring-inverted/40'
                  "
                  :aria-label="color"
                  :aria-pressed="form.color === color"
                  @click="form.color = color"
                />
              </UTooltip>
            </div>
          </UFormField>
          <UFormField
            v-if="dependsOnItems.length > 0"
            label="Depends on"
            :description="`Other ${pluralTypeName.toLowerCase()}`"
          >
            <USelect
              v-model="form.dependsOn"
              :items="dependsOnItems"
              value-key="value"
              multiple
              placeholder="None"
              class="w-full"
            />
          </UFormField>
          <div class="flex items-center justify-end gap-2">
            <UButton
              variant="ghost"
              size="xs"
              label="Cancel"
              @click="cancelForm"
            />
            <UButton
              size="xs"
              :label="formMode === 'create' ? 'Create' : 'Save'"
              :disabled="!form.name.trim()"
              :loading="saving"
              @click="submitForm"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- ── Delete confirm (with reassign/clear guard) ─────────────────── -->
    <UModal
      :open="!!deleteTarget"
      :title="`Delete ${deleteTarget?.tag}?`"
      @update:open="
        (v) => {
          if (!v) deleteTarget = null
        }
      "
    >
      <template #body>
        <div class="space-y-4">
          <p class="text-sm text-default">
            Permanently delete <strong>{{ deleteTarget?.name }}</strong> ({{ deleteTarget?.tag }})?
            This cannot be undone.
          </p>
          <template v-if="deleteAffectedCount > 0">
            <p class="text-sm text-warning">
              {{ deleteAffectedCount }}
              {{ deleteAffectedCount === 1 ? 'card is' : 'cards are' }} assigned to this
              {{ configTypeName.toLowerCase() }}.
            </p>
            <UFormField label="Reassign those cards to">
              <USelect
                v-model="reassignTo"
                :items="reassignItems"
                value-key="value"
                class="w-full"
              />
            </UFormField>
          </template>
        </div>
      </template>
      <template #footer>
        <div class="flex items-center justify-end gap-2">
          <UButton
            variant="ghost"
            label="Cancel"
            @click="deleteTarget = null"
          />
          <UButton
            color="error"
            label="Delete"
            :loading="deleting"
            @click="confirmDelete"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import type { Workstream, WorkstreamConfig } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import {
  workstreamBadgeColor,
  workstreamDotStyle,
  WORKSTREAM_COLORS
} from '@renderer/utils/workstreamColor'

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const sidePanel = useKanbanSidePanel()
const toast = useToast()

const NUMBERING_MODEL_ITEMS = [
  { label: 'Alpha (WA, WB, WC)', value: 'alpha' },
  { label: 'Integer (W1, W2, W3)', value: 'integer' },
  { label: 'Decimal (W1, W2.4)', value: 'decimal' }
]

// ── effective config + registry ─────────────────────────────────────────────
const workstreams = computed<Workstream[]>(() => kanban.workstreams)
const config = computed(() => kanban.workstreamConfig)
const configTypeName = computed(() => config.value.typeName || 'Workstream')
const pluralTypeName = computed(() => `${configTypeName.value}s`)
const allowProjectOverride = computed(
  () => settingsStore.get('workstreams.allowProjectOverride') as boolean
)
const overrideActive = computed(() => kanban.workstreamSnapshot?.projectOverrideActive ?? false)

function countFor(tag: string): number {
  return kanban.cardsByWorkstream[tag]?.length ?? 0
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

// ── per-project config override ─────────────────────────────────────────────
const configDraft = reactive<WorkstreamConfig>({
  typeName: 'Workstream',
  typeInitial: 'W',
  numberingModel: 'alpha',
  forceAssignment: false
})

function syncDraftFromConfig(): void {
  const c = config.value
  configDraft.typeName = c.typeName
  configDraft.typeInitial = c.typeInitial
  configDraft.numberingModel = c.numberingModel
  configDraft.forceAssignment = c.forceAssignment
}

watch([config, overrideActive], () => syncDraftFromConfig(), { immediate: true })

const configDirty = computed(() => {
  const c = config.value
  return (
    configDraft.typeName !== c.typeName ||
    configDraft.typeInitial !== c.typeInitial ||
    configDraft.numberingModel !== c.numberingModel ||
    configDraft.forceAssignment !== c.forceAssignment
  )
})

async function toggleOverride(next: boolean): Promise<void> {
  try {
    if (next) {
      await window.api.workstreamSetProjectConfig({ ...config.value })
    } else {
      await window.api.workstreamSetProjectConfig(null)
    }
    await kanban.loadWorkstreams()
  } catch (e) {
    toast.add({
      title: 'Could not update project configuration',
      description: errorMessage(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

async function saveConfig(): Promise<void> {
  try {
    await window.api.workstreamSetProjectConfig({
      typeName: configDraft.typeName.trim() || 'Workstream',
      typeInitial: configDraft.typeInitial.trim() || 'W',
      numberingModel: configDraft.numberingModel,
      forceAssignment: configDraft.forceAssignment
    })
    await kanban.loadWorkstreams()
    toast.add({
      title: 'Project configuration saved',
      icon: 'i-lucide-check',
      color: 'success'
    })
  } catch (e) {
    toast.add({
      title: 'Could not save project configuration',
      description: errorMessage(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

// ── create / edit form ──────────────────────────────────────────────────────
type FormMode = 'closed' | 'create' | 'edit'
const formMode = ref<FormMode>('closed')
const editingTag = ref<string | null>(null)
const saving = ref(false)

const form = reactive<{
  name: string
  tag: string
  description: string
  color: string
  dependsOn: string[]
}>({ name: '', tag: '', description: '', color: '', dependsOn: [] })

function resetForm(): void {
  form.name = ''
  form.tag = ''
  form.description = ''
  form.color = ''
  form.dependsOn = []
}

function startCreate(): void {
  resetForm()
  editingTag.value = null
  formMode.value = 'create'
}

function startEdit(ws: Workstream): void {
  form.name = ws.name
  form.tag = ws.tag
  form.description = ws.description ?? ''
  form.color = ws.color ?? ''
  form.dependsOn = [...(ws.dependsOn ?? [])]
  editingTag.value = ws.tag
  formMode.value = 'edit'
}

function cancelForm(): void {
  formMode.value = 'closed'
  editingTag.value = null
}

const dependsOnItems = computed(() =>
  workstreams.value
    .filter((w) => w.tag !== editingTag.value)
    .map((w) => ({ label: `${w.tag} · ${w.name}`, value: w.tag }))
)

function bijectiveBase26(ordinal: number): string {
  let n = Math.max(1, Math.floor(ordinal))
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

const nextTagPreview = computed(() => {
  const c = config.value
  const ordinal = workstreams.value.length + 1
  const suffix = c.numberingModel === 'alpha' ? bijectiveBase26(ordinal) : String(ordinal)
  return `${c.typeInitial}${suffix}`
})

async function submitForm(): Promise<void> {
  const name = form.name.trim()
  if (!name) return
  saving.value = true
  try {
    const dependsOn = form.dependsOn.filter((t) => t !== editingTag.value)
    if (formMode.value === 'create') {
      await window.api.workstreamCreate({
        name,
        tag: form.tag.trim() || undefined,
        description: form.description.trim() || undefined,
        color: form.color || undefined,
        dependsOn
      })
    } else if (editingTag.value) {
      await window.api.workstreamUpdate(editingTag.value, {
        name,
        description: form.description.trim(),
        color: form.color,
        dependsOn
      })
    }
    await kanban.loadWorkstreams()
    formMode.value = 'closed'
    editingTag.value = null
  } catch (e) {
    toast.add({
      title: 'Could not save workstream',
      description: errorMessage(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  } finally {
    saving.value = false
  }
}

// ── reorder ─────────────────────────────────────────────────────────────────
async function moveWorkstream(tag: string, dir: 'up' | 'down'): Promise<void> {
  const list = workstreams.value
  const idx = list.findIndex((w) => w.tag === tag)
  const swapIdx = dir === 'up' ? idx - 1 : idx + 1
  if (idx === -1 || swapIdx < 0 || swapIdx >= list.length) return
  const a = list[idx]
  const b = list[swapIdx]
  try {
    await window.api.workstreamUpdate(a.tag, { order: b.order })
    await window.api.workstreamUpdate(b.tag, { order: a.order })
    await kanban.loadWorkstreams()
  } catch (e) {
    toast.add({
      title: 'Could not reorder',
      description: errorMessage(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  }
}

// ── delete with reassign/clear guard ────────────────────────────────────────
const deleteTarget = ref<Workstream | null>(null)
const reassignTo = ref<string>('')
const deleting = ref(false)

const deleteAffectedCount = computed(() =>
  deleteTarget.value ? countFor(deleteTarget.value.tag) : 0
)

const reassignItems = computed(() => [
  { label: 'Clear assignment', value: '' },
  ...workstreams.value
    .filter((w) => w.tag !== deleteTarget.value?.tag)
    .map((w) => ({ label: `${w.tag} · ${w.name}`, value: w.tag }))
])

function requestDelete(ws: Workstream): void {
  deleteTarget.value = ws
  reassignTo.value = ''
}

async function confirmDelete(): Promise<void> {
  const ws = deleteTarget.value
  if (!ws) return
  deleting.value = true
  try {
    const affected = kanban.cardsByWorkstream[ws.tag] ?? []
    for (const card of affected) {
      await kanban.updateCard(card.taskId, { workstream: reassignTo.value })
    }
    await window.api.workstreamDelete(ws.tag)
    await kanban.loadWorkstreams()
    deleteTarget.value = null
    toast.add({
      title: `Deleted ${ws.tag}`,
      description: affected.length
        ? reassignTo.value
          ? `${affected.length} card(s) reassigned to ${reassignTo.value}`
          : `${affected.length} card(s) unassigned`
        : ws.name,
      icon: 'i-lucide-trash-2',
      color: 'neutral'
    })
    if (editingTag.value === ws.tag) cancelForm()
  } catch (e) {
    toast.add({
      title: 'Could not delete workstream',
      description: errorMessage(e),
      color: 'error',
      icon: 'i-lucide-alert-circle'
    })
  } finally {
    deleting.value = false
  }
}

// ── dirty registration ──────────────────────────────────────────────────────
const dirty = computed(() => configDirty.value || formMode.value !== 'closed')

onMounted(() => {
  sidePanel.registerDirty(dirty)
  if (sidePanel.workstreamCreateOnOpen.value) {
    sidePanel.workstreamCreateOnOpen.value = false
    startCreate()
  }
})
onUnmounted(() => sidePanel.registerDirty(ref(false)))
</script>
