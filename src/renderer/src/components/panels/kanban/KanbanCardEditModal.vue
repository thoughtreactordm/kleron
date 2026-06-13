<template>
  <UModal
    :open="true"
    :title="isNew ? 'New Card' : 'Edit Card'"
    :prevent-close="false"
    @update:open="
      (v) => {
        if (!v) emit('close')
      }
    "
  >
    <template #body>
      <div class="space-y-4">
        <UFormField label="Title">
          <UInput
            v-model="form.title"
            placeholder="Card title"
            autofocus
            class="w-full"
            @keydown.enter.prevent="save"
          />
        </UFormField>

        <div class="grid grid-cols-2 gap-4">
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
          <div class="grid grid-cols-2 gap-4">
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

        <UFormField label="Body">
          <div class="space-y-2">
            <div class="flex items-center gap-2">
              <UButton
                size="xs"
                variant="ghost"
                color="neutral"
                :label="previewMode ? 'Edit' : 'Preview'"
                :icon="previewMode ? 'i-lucide-pencil' : 'i-lucide-eye'"
                @click="previewMode = !previewMode"
              />
            </div>
            <div
              v-if="previewMode"
              class="chat-markdown text-sm min-h-30 px-3 py-2 bg-muted ring ring-default rounded-md text-default leading-relaxed"
              v-html="renderedBody"
            />
            <UTextarea
              v-else
              v-model="form.body"
              placeholder="Card description (Markdown)…"
              :rows="8"
              class="w-full font-mono text-xs"
            />
          </div>
        </UFormField>
      </div>
    </template>

    <template #footer>
      <div class="flex items-center justify-end gap-2">
        <UButton
          variant="ghost"
          label="Cancel"
          @click="emit('close')"
        />
        <UButton
          label="Save"
          :disabled="!form.title.trim() || workstreamError"
          @click="save"
        />
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
import { ref, computed, reactive } from 'vue'
import type { KanbanCard, KanbanColumn } from '@shared/kanban'
import type { KanbanCardCreate, KanbanCardUpdate } from '@shared/kanban'
import { renderMarkdown } from '@renderer/utils/markdown'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'

const props = defineProps<{
  card: KanbanCard | null
  columns: KanbanColumn[]
}>()

const emit = defineEmits<{
  save: [taskId: string | null, data: KanbanCardCreate | KanbanCardUpdate]
  close: []
}>()

const kanban = useKanbanStore()
const settingsStore = useSettingsStore()

const isNew = computed(() => props.card === null)
const previewMode = ref(false)

const form = reactive({
  title: props.card?.title ?? '',
  status: props.card?.status ?? props.columns[0]?.id ?? 'backlog',
  priority: props.card?.priority ?? 'none',
  // A new card defaults to the last-used stream (quick-add parity) when forced.
  workstream:
    props.card?.workstream ??
    (props.card === null && kanban.workstreamConfig.forceAssignment
      ? (kanban.lastUsedWorkstream ?? '')
      : ''),
  workstreamDependsOn: [...(props.card?.workstreamDependsOn ?? [])] as string[],
  body: props.card?.body ?? ''
})

const labelsText = ref(props.card?.labels.join(', ') ?? '')

// ── workstreams (W4) ────────────────────────────────────────────────────────
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const workstreamConfig = computed(() => kanban.workstreamConfig)
const forceAssignment = computed(() => workstreamConfig.value.forceAssignment)

// `''` is the explicit "unassigned" choice — only offered when not forced.
const workstreamItems = computed(() => {
  const streams = kanban.workstreams.map((w) => ({ label: `${w.tag} · ${w.name}`, value: w.tag }))
  return forceAssignment.value ? streams : [{ label: 'No workstream', value: '' }, ...streams]
})

// Depends-on offers every OTHER stream (a card can't depend on its own stream).
const dependsOnItems = computed(() =>
  kanban.workstreams
    .filter((w) => w.tag !== form.workstream)
    .map((w) => ({ label: `${w.tag} · ${w.name}`, value: w.tag }))
)

const workstreamError = computed(
  () => workstreamsEnabled.value && forceAssignment.value && !form.workstream.trim()
)

const statusItems = computed(() => props.columns.map((c) => ({ label: c.title, value: c.id })))

const priorityItems = [
  { label: 'None', value: 'none' },
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' },
  { label: 'Urgent', value: 'urgent' }
]

const renderedBody = computed(() => {
  if (!form.body.trim()) return '<p class="text-muted text-sm">No content.</p>'
  return renderMarkdown(form.body)
})

function save(): void {
  if (!form.title.trim()) return
  if (workstreamError.value) return
  const labels = labelsText.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const data: KanbanCardCreate | KanbanCardUpdate = {
    title: form.title.trim(),
    status: form.status,
    priority: form.priority as KanbanCard['priority'],
    labels,
    body: form.body
  }
  // Only thread workstream fields through when the feature is on — otherwise an
  // empty value would clear an assignment a non-workstream user never sees.
  if (workstreamsEnabled.value) {
    data.workstream = form.workstream
    data.workstreamDependsOn = form.workstreamDependsOn.filter((t) => t !== form.workstream)
    if (form.workstream.trim()) kanban.setLastUsedWorkstream(form.workstream)
  }
  emit('save', props.card?.taskId ?? null, data)
}
</script>
