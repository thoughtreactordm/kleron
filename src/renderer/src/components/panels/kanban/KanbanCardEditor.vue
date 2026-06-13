<template>
  <div class="flex flex-col h-full">
    <!-- Properties -->
    <div class="shrink-0 max-h-[50%] overflow-y-auto p-3 space-y-3">
      <UInput
        v-model="form.title"
        placeholder="Card title"
        size="lg"
        autofocus
        class="w-full"
      />

      <div class="grid grid-cols-2 gap-3">
        <UFormField label="Status">
          <USelect
            v-model="form.status"
            :items="statusItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>
        <UFormField label="Priority">
          <USelect
            v-model="form.priority"
            :items="priorityItems"
            value-key="value"
            class="w-full"
          />
        </UFormField>
      </div>

      <UFormField
        label="Labels"
        description="Comma-separated"
      >
        <UInput
          v-model="labelsText"
          placeholder="bug, feature, ux"
          class="w-full"
        />
      </UFormField>

      <template v-if="workstreamsEnabled">
        <div class="grid grid-cols-2 gap-3">
          <UFormField
            :label="workstreamConfig.typeName"
            :required="forceAssignment"
            :error="workstreamError ? `${workstreamConfig.typeName} is required` : undefined"
          >
            <USelect
              v-model="form.workstream"
              :items="workstreamItems"
              value-key="value"
              :placeholder="`Assign a ${workstreamConfig.typeName.toLowerCase()}`"
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Depends on"
            description="Other workstreams"
          >
            <USelect
              v-model="form.workstreamDependsOn"
              :items="dependsOnItems"
              value-key="value"
              multiple
              placeholder="None"
              class="w-full"
            />
          </UFormField>
        </div>
      </template>
    </div>

    <!-- Body header + mode toggle -->
    <div class="flex items-center px-3 py-1.5 border-t border-default shrink-0">
      <span class="text-xs font-medium text-muted">Body</span>
      <UButton
        class="ml-auto"
        size="xs"
        variant="ghost"
        color="neutral"
        :icon="bodyMode === 'edit' ? 'i-lucide-eye' : 'i-lucide-pencil'"
        :label="bodyMode === 'edit' ? 'Preview' : 'Edit'"
        @click="bodyMode = bodyMode === 'edit' ? 'view' : 'edit'"
      />
    </div>

    <!-- Body: editor (kept alive) or viewer -->
    <div class="flex-1 min-h-0 relative">
      <div
        v-show="bodyMode === 'edit'"
        class="absolute inset-0"
      >
        <MarkdownEditor
          v-model="form.body"
          @save="save"
        />
      </div>
      <MarkdownViewer
        v-if="bodyMode === 'view'"
        :content="form.body || '*No description.*'"
        class="h-full"
      />
    </div>

    <!-- Footer -->
    <div class="flex items-center gap-2 px-3 py-2 border-t border-default shrink-0">
      <UButton
        v-if="!isNew"
        icon="i-lucide-external-link"
        size="xs"
        variant="ghost"
        color="neutral"
        aria-label="Open file"
        @click="emit('open-file')"
      />
      <UButton
        v-if="!isNew"
        icon="i-lucide-pin"
        size="xs"
        variant="ghost"
        color="neutral"
        aria-label="Pin to chat"
        @click="emit('pin-to-chat')"
      />
      <div class="flex-1" />
      <UButton
        v-if="dirty"
        size="xs"
        variant="ghost"
        color="neutral"
        label="Discard"
        @click="resetForm"
      />
      <UButton
        label="Save"
        size="xs"
        :disabled="!canSave"
        @click="save"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import type { KanbanCard, KanbanColumn } from '@shared/kanban'
import type { KanbanCardCreate, KanbanCardUpdate } from '@shared/kanban'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'
import MarkdownViewer from '@renderer/components/shared/markdown/MarkdownViewer.vue'

const props = defineProps<{
  card: KanbanCard | null
  columns: KanbanColumn[]
}>()

const emit = defineEmits<{
  save: [taskId: string | null, data: KanbanCardCreate | KanbanCardUpdate]
  'open-file': []
  'pin-to-chat': []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()
const sidePanel = useKanbanSidePanel()

const isNew = computed(() => props.card === null)
const bodyMode = ref<'edit' | 'view'>('edit')

// ── Form state ──────────────────────────────────────────────────────────────
const form = reactive({
  title: '',
  status: '',
  priority: 'none' as KanbanCard['priority'],
  workstream: '',
  workstreamDependsOn: [] as string[],
  body: ''
})
const labelsText = ref('')
const baselineKey = ref('')

function formKey(): string {
  return JSON.stringify([
    form.title,
    form.status,
    form.priority,
    form.workstream,
    form.workstreamDependsOn,
    form.body,
    labelsText.value
  ])
}

function initForm(card: KanbanCard | null): void {
  form.title = card?.title ?? ''
  form.status = card?.status ?? props.columns[0]?.id ?? 'backlog'
  form.priority = card?.priority ?? 'none'
  form.workstream =
    card?.workstream ??
    (card === null && kanban.workstreamConfig.forceAssignment
      ? (kanban.lastUsedWorkstream ?? '')
      : '')
  form.workstreamDependsOn = [...(card?.workstreamDependsOn ?? [])]
  form.body = card?.body ?? ''
  labelsText.value = card?.labels.join(', ') ?? ''
  baselineKey.value = formKey()
}

function resetForm(): void {
  initForm(props.card)
}

const dirty = computed(() => formKey() !== baselineKey.value)
const canSave = computed(() => form.title.trim() !== '' && !workstreamError.value)

// ── Workstreams ─────────────────────────────────────────────────────────────
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const workstreamConfig = computed(() => kanban.workstreamConfig)
const forceAssignment = computed(() => workstreamConfig.value.forceAssignment)

const workstreamItems = computed(() => {
  const streams = kanban.workstreams.map((w) => ({ label: `${w.tag} · ${w.name}`, value: w.tag }))
  return forceAssignment.value ? streams : [{ label: 'No workstream', value: '' }, ...streams]
})

const dependsOnItems = computed(() =>
  kanban.workstreams
    .filter((w) => w.tag !== form.workstream)
    .map((w) => ({ label: `${w.tag} · ${w.name}`, value: w.tag }))
)

const workstreamError = computed(
  () => workstreamsEnabled.value && forceAssignment.value && !form.workstream.trim()
)

// ── Status & Priority items ─────────────────────────────────────────────────
const statusItems = computed(() => props.columns.map((c) => ({ label: c.title, value: c.id })))

const priorityItems = [
  { label: 'None', value: 'none' },
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' },
  { label: 'Urgent', value: 'urgent' }
]

// ── Save ────────────────────────────────────────────────────────────────────
function save(): void {
  if (!canSave.value) return
  const labels = labelsText.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const data: KanbanCardCreate | KanbanCardUpdate = {
    title: form.title.trim(),
    status: form.status,
    priority: form.priority,
    labels,
    body: form.body
  }
  if (workstreamsEnabled.value) {
    data.workstream = form.workstream
    data.workstreamDependsOn = form.workstreamDependsOn.filter((t) => t !== form.workstream)
    if (form.workstream.trim()) kanban.setLastUsedWorkstream(form.workstream)
  }
  emit('save', props.card?.taskId ?? null, data)
  baselineKey.value = formKey()
}

// ── Dirty registration ──────────────────────────────────────────────────────
onMounted(() => sidePanel.registerDirty(dirty))
onUnmounted(() => sidePanel.registerDirty(ref(false)))

watch(
  () => props.card?.taskId,
  () => initForm(props.card),
  { immediate: true }
)
</script>
