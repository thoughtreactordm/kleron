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
              class="body-preview prose prose-sm max-w-none"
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
          :disabled="!form.title.trim()"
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

const props = defineProps<{
  card: KanbanCard | null
  columns: KanbanColumn[]
}>()

const emit = defineEmits<{
  save: [taskId: string | null, data: KanbanCardCreate | KanbanCardUpdate]
  close: []
}>()

const isNew = computed(() => props.card === null)
const previewMode = ref(false)

const form = reactive({
  title: props.card?.title ?? '',
  status: props.card?.status ?? props.columns[0]?.id ?? 'backlog',
  priority: props.card?.priority ?? 'none',
  body: props.card?.body ?? ''
})

const labelsText = ref(props.card?.labels.join(', ') ?? '')

const statusItems = computed(() => props.columns.map((c) => ({ label: c.title, value: c.id })))

const priorityItems = [
  { label: 'None', value: 'none' },
  { label: 'Low', value: 'low' },
  { label: 'Medium', value: 'medium' },
  { label: 'High', value: 'high' },
  { label: 'Urgent', value: 'urgent' }
]

const renderedBody = computed(() => {
  if (!form.body) return '<p class="text-muted text-sm">No content.</p>'
  return form.body
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br>')
})

function save(): void {
  if (!form.title.trim()) return
  const labels = labelsText.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const data = {
    title: form.title.trim(),
    status: form.status,
    priority: form.priority as KanbanCard['priority'],
    labels,
    body: form.body
  }
  emit('save', props.card?.taskId ?? null, data)
}
</script>

<style scoped>
.body-preview {
  min-height: 120px;
  padding: 8px 12px;
  background: var(--ui-bg-muted);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius);
  font-size: 0.8125rem;
  color: var(--ui-text);
  line-height: 1.6;
}
</style>
