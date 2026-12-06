<template>
  <div class="flex flex-col h-full">
    <!-- Properties -->
    <div class="shrink-0 max-h-[55%] overflow-y-auto p-3 space-y-3">
      <UInput
        v-model="form.title"
        aria-label="Card title"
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
          <UTooltip :text="row.value">
            <dd
              class="min-w-0 flex-1 truncate text-default"
              :class="row.mono ? 'font-mono type-micro' : ''"
            >
              {{ row.value }}
            </dd>
          </UTooltip>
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

      <div class="space-y-2">
        <UFormField label="Blocked">
          <div class="flex items-center gap-2">
            <USwitch v-model="form.blocked" />
            <span class="text-xs text-muted">
              {{ form.blocked ? 'Flagged as blocked in its current column' : 'Not blocked' }}
            </span>
          </div>
        </UFormField>
        <UInput
          v-if="form.blocked"
          v-model="form.blockedReason"
          aria-label="Blocker reason"
          placeholder="What is blocking this card? (optional)"
          size="sm"
          class="w-full"
        />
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
              :filter-fields="['label', 'description', 'value']"
              :search-input="{ placeholder: 'Search…' }"
              :ui="{ viewport: 'max-h-60' }"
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
              :filter-fields="['label', 'description', 'value']"
              multiple
              :search-input="{ placeholder: 'Search…' }"
              :ui="{ viewport: 'max-h-60' }"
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
          :filter-fields="['label', 'wsId', 'description', 'value']"
          multiple
          icon="i-lucide-link"
          :search-input="{ placeholder: 'Search cards by title or ID…' }"
          :ui="{ viewport: 'max-h-60' }"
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
        <UFormField label="Wave">
          <UInput
            v-model="form.wave"
            icon="i-lucide-layers"
            placeholder="e.g. Wave 1"
            class="w-full"
          />
        </UFormField>
        <UFormField label="Ticket key">
          <UInput
            v-model="form.ticketKey"
            icon="i-lucide-ticket"
            placeholder="e.g. PROJ-124"
            class="w-full"
          />
        </UFormField>
      </div>

      <UFormField
        v-if="showRepoField"
        label="Repo"
        description="Target workspace folder for this card"
      >
        <USelectMenu
          v-model="repoModel"
          :items="repoItems"
          value-key="value"
          icon="i-lucide-folder-git-2"
          :filter-fields="['label', 'description', 'value']"
          :search-input="{ placeholder: 'Search repos…' }"
          :ui="{ viewport: 'max-h-60' }"
          placeholder="No repo"
          class="w-full"
        />
      </UFormField>

      <UFormField label="Branch">
        <UInput
          v-model="form.branch"
          icon="i-lucide-git-branch"
          placeholder="e.g. feat/PROJ-124-add-api"
          class="w-full font-mono"
        />
      </UFormField>

      <UFormField
        label="Pull request URL"
        :error="prUrlError"
      >
        <UInput
          v-model="form.prUrl"
          type="url"
          icon="i-lucide-git-pull-request"
          :placeholder="PR_URL_PLACEHOLDER"
          class="w-full"
        />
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

    <!-- Body. The slideout read view owns preview; this form is always the editor. -->
    <div
      class="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-default shrink-0"
    >
      <span class="text-xs font-medium text-muted">Body</span>
      <UButton
        size="xs"
        variant="ghost"
        color="neutral"
        icon="i-lucide-file-text"
        label="Insert template"
        data-testid="insert-body-template-btn"
        @click="insertBodyTemplate"
      />
    </div>

    <div class="relative min-h-0 flex-1">
      <div class="absolute inset-0">
        <MarkdownEditor
          v-model="form.body"
          @save="save"
        />
      </div>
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
        v-if="!isNew"
        size="xs"
        variant="ghost"
        color="neutral"
        :label="dirty ? 'Discard' : 'Cancel'"
        @click="emit('cancel')"
      />
      <UButton
        v-else-if="dirty"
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
import { useKanbanStore } from '@renderer/stores/kanban'
import { useKanbanSidePanel } from '@renderer/composables/useKanbanSidePanel'
import { workstreamBadgeColor, workstreamDotStyle } from '@renderer/utils/workstreamColor'
import { isValidPrUrl } from '@renderer/utils/kanbanMeta'
import MarkdownEditor from '@renderer/components/shared/markdown/MarkdownEditor.vue'
import {
  NO_AGENT,
  NO_EFFORT,
  NO_REPO,
  NO_WORKSTREAM,
  formatKanbanTimestamp,
  useKanbanCardFields
} from '@renderer/composables/useKanbanCardFields'

const props = defineProps<{
  card: KanbanCard | null
  columns: KanbanColumn[]
}>()

const emit = defineEmits<{
  save: [taskId: string | null, data: KanbanCardCreate | KanbanCardUpdate]
  cancel: []
  'open-file': []
  'pin-to-chat': []
}>()

const kanban = useKanbanStore()
const sidePanel = useKanbanSidePanel()

const isNew = computed(() => props.card === null)

/** Characters that finalize a typed label in the taglist. */
const LABEL_DELIMITER = /[,\n]/

/** Kept in script rather than a template literal prop (vue-tsc 3.3 `//` bug). */
const PR_URL_PLACEHOLDER = 'https://github.com/org/repo/pull/412'

/** Lightweight structured markdown scaffold for card descriptions (spec-kanban-v2 §5.3.3). */
const CARD_BODY_TEMPLATE = [
  '## Business case',
  '',
  '## Acceptance criteria',
  '- [ ] ',
  '',
  '## Notes',
  ''
].join('\n')

function insertBodyTemplate(): void {
  if (!form.body.trim()) {
    form.body = CARD_BODY_TEMPLATE
  } else {
    form.body = `${form.body.trimEnd()}\n\n${CARD_BODY_TEMPLATE}`
  }
}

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
  blocked: false,
  blockedReason: '',
  wave: '',
  repo: '',
  branch: '',
  prUrl: '',
  ticketKey: '',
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
    form.blocked,
    form.blockedReason,
    form.wave,
    form.repo,
    form.branch,
    form.prUrl,
    form.ticketKey,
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
  form.blocked = !!card?.blocked
  form.blockedReason = card?.blockedReason ?? ''
  form.wave = card?.wave ?? ''
  form.repo = card?.repo ?? ''
  form.branch = card?.branch ?? ''
  form.prUrl = card?.prUrl ?? ''
  form.ticketKey = card?.ticketKey ?? ''
  form.body = card?.body ?? ''
  baselineKey.value = formKey()
}

function resetForm(): void {
  initForm(props.card)
}

const {
  statusItems,
  statusMeta,
  priorityItems,
  priorityMeta,
  workstreamsEnabled,
  workstreamConfig,
  forceAssignment,
  pluralTypeName,
  workstreamItems,
  dependsOnItems,
  cardDependsOnItems,
  agentItems,
  selectedAgent,
  agentLeadingIcon,
  effortItems,
  effortEnabled,
  isMultiRoot,
  repoItems
} = useKanbanCardFields({
  columns: () => props.columns,
  taskId: () => props.card?.taskId,
  workstream: () => form.workstream,
  agentId: () => form.agent,
  repo: () => form.repo
})

const dirty = computed(() => formKey() !== baselineKey.value)

const showRepoField = computed(() => isMultiRoot.value || !!props.card?.repo || !!form.repo.trim())

const repoModel = computed<string>({
  get: () => form.repo || NO_REPO,
  set: (value) => {
    form.repo = value === NO_REPO ? '' : value
  }
})

const workstreamModel = computed<string>({
  get: () => form.workstream || NO_WORKSTREAM,
  set: (value) => {
    form.workstream = value === NO_WORKSTREAM ? '' : value
  }
})

const selectedWorkstream = computed(() => kanban.workstreamByTag(form.workstream))

const workstreamError = computed(
  () => workstreamsEnabled.value && forceAssignment.value && !form.workstream.trim()
)

const prUrlError = computed(() => {
  const raw = form.prUrl.trim()
  if (!raw) return undefined
  return isValidPrUrl(raw) ? undefined : 'Enter a valid http:// or https:// URL'
})

const canSave = computed(
  () => form.title.trim() !== '' && !workstreamError.value && !prUrlError.value
)

const agentModel = computed<string>({
  get: () => form.agent || NO_AGENT,
  set: (value) => {
    form.agent = value === NO_AGENT ? '' : value
  }
})

const effortModel = computed<ReasoningEffort | typeof NO_EFFORT>({
  get: () => form.effort || NO_EFFORT,
  set: (value) => {
    form.effort = value === NO_EFFORT ? '' : value
  }
})

// Drop an effort that the newly-selected agent can no longer accept.
watch(
  () => [selectedAgent.value?.brand, selectedAgent.value?.supportsEffort],
  () => {
    if (form.effort && !effortItems.value.some((option) => option.value === form.effort)) {
      form.effort = ''
    }
  }
)

const readonlyProps = computed<{ label: string; value: string; mono?: boolean }[]>(() => {
  const card = props.card
  if (!card) return []
  const rows: { label: string; value: string; mono?: boolean }[] = [
    { label: 'ID', value: card.taskId, mono: true }
  ]
  if (card.workstreamId) {
    rows.push({ label: `${workstreamConfig.value.typeName} ID`, value: card.workstreamId })
  }
  rows.push({ label: 'Created', value: formatKanbanTimestamp(card.created) })
  rows.push({ label: 'Updated', value: formatKanbanTimestamp(card.updated) })
  return rows
})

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
    blocked: form.blocked,
    blockedReason: form.blocked ? form.blockedReason.trim() : '',
    wave: form.wave.trim(),
    ...(showRepoField.value ? { repo: form.repo.trim() } : {}),
    branch: form.branch.trim(),
    prUrl: form.prUrl.trim(),
    ticketKey: form.ticketKey.trim(),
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
