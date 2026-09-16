<template>
  <div class="flex flex-col h-full">
    <!-- Properties -->
    <div class="shrink-0 max-h-[55%] overflow-y-auto p-3 space-y-3">
      <UInput
        v-model="form.title"
        placeholder="Card title"
        size="lg"
        autofocus
        class="w-full"
      />

      <!-- Read-only property readout (existing cards) -->
      <dl
        v-if="readonlyProps.length"
        class="rounded-lg ring-1 ring-default bg-elevated/40 px-3 py-2 space-y-1"
      >
        <div
          v-for="row in readonlyProps"
          :key="row.label"
          class="flex items-baseline gap-3 text-xs"
        >
          <dt class="w-28 shrink-0 text-muted">{{ row.label }}</dt>
          <dd
            class="min-w-0 flex-1 truncate text-default"
            :class="row.mono ? 'font-mono text-[11px]' : ''"
            :title="row.value"
          >
            {{ row.value }}
          </dd>
        </div>
      </dl>

      <div class="grid grid-cols-2 gap-3">
        <UFormField label="Status">
          <USelectMenu
            v-model="form.status"
            :items="statusItems"
            value-key="value"
            :search-input="false"
            class="w-full"
          >
            <template #leading>
              <UIcon
                :name="statusMeta(form.status).icon"
                class="size-4"
                :class="statusMeta(form.status).color"
              />
            </template>
            <template #item-leading="{ item }">
              <UIcon
                :name="statusMeta(item.value).icon"
                class="size-4"
                :class="statusMeta(item.value).color"
              />
            </template>
          </USelectMenu>
        </UFormField>
        <UFormField label="Priority">
          <USelectMenu
            v-model="form.priority"
            :items="priorityItems"
            value-key="value"
            :search-input="false"
            class="w-full"
          >
            <template #leading>
              <UIcon
                :name="priorityMeta(form.priority).icon"
                class="size-4"
                :class="priorityMeta(form.priority).color"
              />
            </template>
            <template #item-leading="{ item }">
              <UIcon
                :name="priorityMeta(item.value).icon"
                class="size-4"
                :class="priorityMeta(item.value).color"
              />
            </template>
          </USelectMenu>
        </UFormField>
      </div>

      <UFormField label="Labels">
        <UInputTags
          v-model="form.labels"
          placeholder="Add label…"
          icon="i-lucide-tag"
          :delimiter="LABEL_DELIMITER"
          add-on-blur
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
            <USelectMenu
              v-model="workstreamModel"
              :items="workstreamItems"
              value-key="value"
              :search-input="workstreamItems.length > 6 ? { placeholder: 'Search…' } : false"
              :placeholder="`Assign a ${workstreamConfig.typeName.toLowerCase()}`"
              class="w-full"
            >
              <template #leading>
                <span
                  class="size-2.5 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(selectedWorkstream?.color)"
                />
              </template>
              <template #item-leading="{ item }">
                <span
                  class="size-2.5 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(item.color)"
                />
              </template>
            </USelectMenu>
          </UFormField>
          <UFormField :label="`Depends on ${pluralTypeName}`">
            <USelectMenu
              v-model="form.workstreamDependsOn"
              :items="dependsOnItems"
              value-key="value"
              multiple
              :search-input="dependsOnItems.length > 6 ? { placeholder: 'Search…' } : false"
              placeholder="None"
              class="w-full"
            >
              <template #item-leading="{ item }">
                <span
                  class="size-2.5 rounded-full ring-1 ring-inset ring-default"
                  :style="workstreamDotStyle(item.color)"
                />
              </template>
            </USelectMenu>
          </UFormField>
        </div>
      </template>

      <UFormField
        label="Depends on cards"
        :description="form.dependsOn.length ? undefined : 'Cards that must land first'"
      >
        <USelectMenu
          v-model="form.dependsOn"
          :items="cardDependsOnItems"
          value-key="value"
          multiple
          icon="i-lucide-link"
          :search-input="{ placeholder: 'Search cards…' }"
          placeholder="No card dependencies"
          class="w-full"
        >
          <template #item-leading="{ item }">
            <UBadge
              v-if="item.wsId"
              :color="workstreamBadgeColor(item.wsColor)"
              variant="subtle"
              size="sm"
              :label="item.wsId"
              class="shrink-0 rounded-sm"
            />
            <UIcon
              v-else
              name="i-lucide-square-dashed"
              class="size-4 text-dimmed"
            />
          </template>
        </USelectMenu>
      </UFormField>

      <div class="grid grid-cols-2 gap-3">
        <UFormField
          label="Agent"
          description="Pre-selects the kickoff picker"
          :class="effortEnabled ? '' : 'col-span-2'"
        >
          <USelectMenu
            v-model="agentModel"
            :items="agentItems"
            value-key="value"
            :search-input="{ placeholder: 'Search agents…' }"
            class="w-full"
          >
            <template #leading>
              <UIcon
                :name="agentLeadingIcon"
                class="size-4 text-dimmed"
              />
            </template>
          </USelectMenu>
        </UFormField>
        <UFormField
          v-if="effortEnabled"
          label="Effort"
          description="Recommended effort level"
        >
          <USelectMenu
            v-model="effortModel"
            :items="effortItems"
            value-key="value"
            :search-input="false"
            class="w-full"
          />
        </UFormField>
      </div>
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
import type { KanbanCard, KanbanColumn, KanbanPriority } from '@shared/kanban'
import type { KanbanCardCreate, KanbanCardUpdate } from '@shared/kanban'
import type { ReasoningEffort } from '@shared/modelCapabilities'
import type { AgentConfig } from '@renderer/types'
import { useKanbanStore } from '@renderer/stores/kanban'
import { useSettingsStore } from '@renderer/stores/settings'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { useAgentConfig } from '@renderer/composables/useAgentConfig'
import { useAntigravityModels } from '@renderer/composables/useAntigravityModels'
import { agentBrandLabel } from '@shared/agentBrands'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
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
const { agents, isAgentAvailable, getAgentById } = useAgentConfig()
const antigravity = useAntigravityModels()
// Antigravity/Google discovery is lazy (spawns a language server) — this
// editor is v-if-mounted only while open, so onMounted is the open trigger,
// mirroring AgentSelector.vue's own popover-open trigger.
onMounted(() => antigravity.ensureModelsLoaded())

const isNew = computed(() => props.card === null)
const bodyMode = ref<'edit' | 'view'>('edit')

/** Characters that finalize a typed label in the taglist. */
const LABEL_DELIMITER = /[,\n]/

// ── Form state ──────────────────────────────────────────────────────────────
const form = reactive({
  title: '',
  status: '',
  priority: 'none' as KanbanPriority,
  labels: [] as string[],
  workstream: '',
  workstreamDependsOn: [] as string[],
  dependsOn: [] as string[],
  agent: '',
  effort: '' as '' | ReasoningEffort,
  body: ''
})
const baselineKey = ref('')

function formKey(): string {
  return JSON.stringify([
    form.title,
    form.status,
    form.priority,
    form.labels,
    form.workstream,
    form.workstreamDependsOn,
    form.dependsOn,
    form.agent,
    form.effort,
    form.body
  ])
}

function initForm(card: KanbanCard | null): void {
  form.title = card?.title ?? ''
  form.status = card?.status ?? props.columns[0]?.id ?? 'backlog'
  form.priority = card?.priority ?? 'none'
  form.labels = [...(card?.labels ?? [])]
  form.workstream =
    card?.workstream ??
    (card === null && kanban.workstreamConfig.forceAssignment
      ? (kanban.lastUsedWorkstream ?? '')
      : '')
  form.workstreamDependsOn = [...(card?.workstreamDependsOn ?? [])]
  // Drop dangling deps to cards that no longer exist so the picker stays clean.
  form.dependsOn = (card?.dependsOn ?? []).filter(
    (id) => id !== card?.taskId && !!kanban.cardByTaskId(id)
  )
  form.agent = card?.agent ?? ''
  form.effort = card?.effort ?? ''
  form.body = card?.body ?? ''
  baselineKey.value = formKey()
}

function resetForm(): void {
  initForm(props.card)
}

const dirty = computed(() => formKey() !== baselineKey.value)
const canSave = computed(() => form.title.trim() !== '' && !workstreamError.value)

// ── Read-only property readout ──────────────────────────────────────────────
function formatTimestamp(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}

const readonlyProps = computed<{ label: string; value: string; mono?: boolean }[]>(() => {
  const c = props.card
  if (!c) return []
  const rows: { label: string; value: string; mono?: boolean }[] = [
    { label: 'ID', value: c.taskId, mono: true }
  ]
  if (c.workstreamId)
    rows.push({ label: `${workstreamConfig.value.typeName} ID`, value: c.workstreamId })
  rows.push({ label: 'Created', value: formatTimestamp(c.created) })
  rows.push({ label: 'Updated', value: formatTimestamp(c.updated) })
  return rows
})

// ── Workstreams ─────────────────────────────────────────────────────────────
const workstreamsEnabled = computed(() => settingsStore.get('workstreams.enabled'))
const workstreamConfig = computed(() => kanban.workstreamConfig)
const forceAssignment = computed(() => workstreamConfig.value.forceAssignment)
const pluralTypeName = computed(() => `${workstreamConfig.value.typeName.toLowerCase()}s`)

// reka-ui's SelectItem forbids an empty-string value (it's reserved for the
// "cleared" state), so the "No workstream" option uses a sentinel that the
// model proxy maps back to '' — keeping form.workstream as '' or a real tag.
const NO_WORKSTREAM = '__none__'

const workstreamItems = computed(() => {
  const streams = kanban.workstreams.map((w) => ({
    label: `${w.tag} · ${w.name}`,
    value: w.tag,
    color: w.color
  }))
  return forceAssignment.value
    ? streams
    : [{ label: 'No workstream', value: NO_WORKSTREAM, color: undefined }, ...streams]
})

const workstreamModel = computed<string>({
  get: () => form.workstream || NO_WORKSTREAM,
  set: (v) => {
    form.workstream = v === NO_WORKSTREAM ? '' : v
  }
})

const selectedWorkstream = computed(() => kanban.workstreamByTag(form.workstream))

const dependsOnItems = computed(() =>
  kanban.workstreams
    .filter((w) => w.tag !== form.workstream)
    .map((w) => ({ label: `${w.tag} · ${w.name}`, value: w.tag, color: w.color }))
)

const workstreamError = computed(
  () => workstreamsEnabled.value && forceAssignment.value && !form.workstream.trim()
)

// ── Card dependencies (other cards) ─────────────────────────────────────────
const cardDependsOnItems = computed(() =>
  kanban.allCards
    .filter((c) => c.taskId !== props.card?.taskId)
    .map((c) => ({
      label: c.title,
      value: c.taskId,
      wsId: c.workstreamId,
      wsColor: kanban.workstreamByTag(c.workstream)?.color
    }))
)

// ── Agent + effort (kickoff defaults) ───────────────────────────────────────
// Mirrors the kickoff picker (KanbanCardPopover): a brand-grouped agent list
// plus a brand-filtered effort list. Stored on the card so kickoff pre-selects.
// reka-ui forbids an empty-string select value — sentinels stand in for "unset".
const NO_AGENT = '__default__'
const NO_EFFORT = '__default__'

const selectedAgent = computed<AgentConfig | undefined>(() =>
  form.agent ? getAgentById(form.agent) : undefined
)

const agentItems = computed(() => {
  const groups = new Map<string, AgentConfig[]>()
  for (const a of agents.value) {
    const key = a.brand ?? 'other'
    const list = groups.get(key)
    if (list) list.push(a)
    else groups.set(key, [a])
  }
  const items: Record<string, unknown>[] = [
    { label: 'Default — chosen at kickoff', value: NO_AGENT, icon: 'i-lucide-sparkles' }
  ]
  for (const [brand, list] of groups) {
    items.push({ type: 'label', label: agentBrandLabel(brand) })
    for (const a of list) {
      items.push({ label: a.label, value: a.id, icon: a.icon, disabled: !isAgentAvailable(a) })
    }
  }
  return items
})

const agentModel = computed<string>({
  get: () => form.agent || NO_AGENT,
  set: (v) => {
    form.agent = v === NO_AGENT ? '' : v
  }
})

const agentLeadingIcon = computed(() => selectedAgent.value?.icon ?? 'i-lucide-sparkles')

const EFFORT_OPTIONS: { value: ReasoningEffort; label: string }[] = [
  { value: 'ultracode', label: 'Ultracode' },
  { value: 'max', label: 'Max' },
  { value: 'xhigh', label: 'XHigh' },
  { value: 'high', label: 'High' },
  { value: 'medium', label: 'Medium' },
  { value: 'low', label: 'Low' }
]

// `max`/`ultracode` are Claude-only; other brands see the reduced set.
const effortItems = computed(() => {
  const opts =
    selectedAgent.value?.brand === 'claude'
      ? EFFORT_OPTIONS
      : EFFORT_OPTIONS.filter((o) => o.value !== 'max' && o.value !== 'ultracode')
  return [{ label: 'Default', value: NO_EFFORT }, ...opts]
})

// Hide effort when the chosen agent's CLI can't take it (e.g. Cursor, Pi).
const effortEnabled = computed(() => selectedAgent.value?.supportsEffort !== false)

const effortModel = computed<string>({
  get: () => form.effort || NO_EFFORT,
  set: (v) => {
    form.effort = v === NO_EFFORT ? '' : (v as ReasoningEffort)
  }
})

// Drop an effort that the newly-selected agent can no longer accept.
watch(
  () => [selectedAgent.value?.brand, selectedAgent.value?.supportsEffort],
  () => {
    if (form.effort && !effortItems.value.some((o) => o.value === form.effort)) form.effort = ''
  }
)

// ── Status & Priority items + presentation ──────────────────────────────────
const statusItems = computed(() => props.columns.map((c) => ({ label: c.title, value: c.id })))

const STATUS_META: Record<string, { icon: string; color: string }> = {
  backlog: { icon: 'i-lucide-inbox', color: 'text-dimmed' },
  blocked: { icon: 'i-lucide-octagon-alert', color: 'text-red-500' },
  todo: { icon: 'i-lucide-circle', color: 'text-muted' },
  'in-progress': { icon: 'i-lucide-circle-dot', color: 'text-blue-500' },
  'in-review': { icon: 'i-lucide-eye', color: 'text-violet-500' },
  done: { icon: 'i-lucide-circle-check', color: 'text-green-500' },
  triage: { icon: 'i-lucide-flag', color: 'text-amber-500' }
}
const DEFAULT_STATUS_META = { icon: 'i-lucide-columns-3', color: 'text-muted' }
function statusMeta(id: string): { icon: string; color: string } {
  return STATUS_META[id] ?? DEFAULT_STATUS_META
}

const PRIORITY_META: Record<KanbanPriority, { label: string; icon: string; color: string }> = {
  none: { label: 'None', icon: 'i-lucide-minus', color: 'text-dimmed' },
  low: { label: 'Low', icon: 'i-lucide-chevrons-down', color: 'text-sky-500' },
  medium: { label: 'Medium', icon: 'i-lucide-equal', color: 'text-amber-500' },
  high: { label: 'High', icon: 'i-lucide-chevrons-up', color: 'text-orange-500' },
  urgent: { label: 'Urgent', icon: 'i-lucide-flame', color: 'text-red-500' }
}
function priorityMeta(p: KanbanPriority): { label: string; icon: string; color: string } {
  return PRIORITY_META[p] ?? PRIORITY_META.none
}

const priorityItems = (Object.keys(PRIORITY_META) as KanbanPriority[]).map((value) => ({
  label: PRIORITY_META[value].label,
  value
}))

// ── Save ────────────────────────────────────────────────────────────────────
function save(): void {
  if (!canSave.value) return
  const labels = form.labels.map((s) => s.trim()).filter(Boolean)
  const data: KanbanCardCreate | KanbanCardUpdate = {
    title: form.title.trim(),
    status: form.status,
    priority: form.priority,
    labels,
    dependsOn: [...form.dependsOn],
    agent: form.agent || undefined,
    effort: form.effort || undefined,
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
