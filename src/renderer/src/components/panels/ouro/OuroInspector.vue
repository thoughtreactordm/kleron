<template>
  <aside
    class="flex w-72 shrink-0 flex-col border-l border-default bg-default"
    aria-label="Node inspector"
  >
    <div class="flex items-center justify-between gap-2 border-b border-default px-3 py-2">
      <p class="type-section-label text-muted truncate">
        {{ node ? meta.label : 'Inspector' }}
      </p>
      <UButton
        v-if="node"
        icon="i-lucide-trash-2"
        size="xs"
        color="neutral"
        variant="ghost"
        aria-label="Delete node"
        @click="emit('delete')"
      />
    </div>

    <div
      v-if="!node"
      class="flex flex-1 items-center justify-center p-4"
    >
      <p class="type-supporting text-muted text-center">Select a node to configure it.</p>
    </div>

    <div
      v-else
      class="flex-1 space-y-3 overflow-y-auto p-3"
    >
      <UFormField label="Label">
        <UInput
          :model-value="node.label ?? ''"
          placeholder="Display label"
          class="w-full"
          @update:model-value="patch({ label: String($event || '') || undefined })"
        />
      </UFormField>

      <UFormField label="Id">
        <UInput
          :model-value="node.id"
          readonly
          class="w-full font-mono text-xs"
        />
      </UFormField>

      <!-- Task -->
      <template v-if="node.kind === 'task'">
        <UFormField
          label="Prompt"
          hint="Sent to the executor at run time"
        >
          <UTextarea
            :model-value="node.prompt"
            :rows="4"
            autoresize
            class="w-full"
            @update:model-value="patchTask({ prompt: String($event ?? '') })"
          />
        </UFormField>
        <UFormField
          label="Executor"
          :hint="executorHint"
        >
          <USelect
            :model-value="taskExecutorId"
            :items="executorItems"
            value-key="value"
            class="w-full"
            @update:model-value="patchTask({ executorId: String($event) })"
          />
        </UFormField>
        <UFormField
          v-if="taskExecutorId === LOOP_EXECUTOR_IDS.DELEGATE"
          label="Model"
          :hint="agentIdHint"
        >
          <USelect
            :model-value="node.agentId?.trim() || NONE"
            :items="delegateModelItems"
            value-key="value"
            class="w-full"
            @update:model-value="
              patchTask({ agentId: !$event || $event === NONE ? undefined : String($event) })
            "
          />
        </UFormField>
        <UFormField
          v-else-if="taskExecutorId !== LOOP_EXECUTOR_IDS.CODEX_CLOUD"
          label="Agent"
          :hint="agentIdHint"
        >
          <div class="flex items-center gap-1">
            <div class="min-w-0 flex-1">
              <AgentSelector
                :selected-id="node.agentId ?? null"
                :brands="taskExecutorId === LOOP_EXECUTOR_IDS.CLAUDE_CLOUD ? ['claude'] : undefined"
                variant="outline"
                block
                @select="patchTask({ agentId: $event })"
              />
            </div>
            <UButton
              v-if="node.agentId"
              icon="i-lucide-x"
              size="xs"
              color="neutral"
              variant="ghost"
              aria-label="Reset agent to default"
              @click="patchTask({ agentId: undefined })"
            />
          </div>
        </UFormField>
        <UFormField label="Effort">
          <USelect
            :model-value="node.effort ?? NONE"
            :items="effortItems"
            class="w-full"
            @update:model-value="
              patchTask({
                effort: (!$event || $event === NONE
                  ? undefined
                  : String($event)) as TaskNode['effort']
              })
            "
          />
        </UFormField>
      </template>

      <!-- Guard -->
      <template v-else-if="node.kind === 'guard'">
        <UFormField label="On trigger">
          <USelect
            :model-value="node.guard.onTrigger"
            :items="guardActionItems"
            class="w-full"
            @update:model-value="patchGuard({ onTrigger: String($event) as GuardAction })"
          />
        </UFormField>
        <UFormField label="Message">
          <UInput
            :model-value="node.guard.message ?? ''"
            placeholder="Checkpoint / notify text"
            class="w-full"
            @update:model-value="patchGuard({ message: String($event || '') || undefined })"
          />
        </UFormField>
        <UFormField
          v-if="node.guard.onTrigger === 'escalate'"
          label="Escalate to executor"
        >
          <USelect
            :model-value="escalateExecutorId"
            :items="executorItems"
            value-key="value"
            class="w-full"
            @update:model-value="patchGuard({ escalateToExecutorId: String($event) })"
          />
        </UFormField>

        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <p class="type-section-label text-muted">Predicates</p>
            <UButton
              size="xs"
              variant="soft"
              color="neutral"
              icon="i-lucide-plus"
              @click="addPredicate"
            >
              Add
            </UButton>
          </div>
          <div
            v-for="(pred, idx) in node.guard.deterministic"
            :key="idx"
            class="space-y-2 rounded-md border border-default p-2"
          >
            <div class="flex items-center gap-2">
              <USelect
                :model-value="pred.kind"
                :items="predicateKindItems"
                class="flex-1"
                @update:model-value="setPredicateKind(idx, String($event) as PredicateKind)"
              />
              <UButton
                icon="i-lucide-x"
                size="xs"
                color="neutral"
                variant="ghost"
                aria-label="Remove predicate"
                @click="removePredicate(idx)"
              />
            </div>
            <UInput
              v-if="'max' in pred"
              :model-value="String(pred.max)"
              type="number"
              placeholder="max"
              class="w-full"
              @update:model-value="updatePredicateNum(idx, 'max', $event)"
            />
            <UInput
              v-if="'maxMs' in pred"
              :model-value="String(pred.maxMs)"
              type="number"
              placeholder="max ms"
              class="w-full"
              @update:model-value="updatePredicateNum(idx, 'maxMs', $event)"
            />
            <UInput
              v-if="'equals' in pred"
              :model-value="String(pred.equals)"
              type="number"
              placeholder="equals"
              class="w-full"
              @update:model-value="updatePredicateNum(idx, 'equals', $event)"
            />
            <UInput
              v-if="pred.kind === 'regex'"
              :model-value="pred.pattern"
              placeholder="regex pattern"
              class="w-full"
              @update:model-value="updatePredicateStr(idx, 'pattern', String($event ?? ''))"
            />
          </div>
        </div>

        <UFormField
          label="Judge model"
          hint="Runs on the cheap delegate queue"
        >
          <USelect
            :model-value="node.guard.judge?.model?.trim() || NONE"
            :items="judgeModelItems"
            value-key="value"
            class="w-full"
            @update:model-value="patchJudgeModel(!$event || $event === NONE ? '' : String($event))"
          />
        </UFormField>
        <UFormField
          v-if="node.guard.judge"
          label="Judge rubric"
        >
          <UTextarea
            :model-value="node.guard.judge.rubric"
            :rows="3"
            autoresize
            class="w-full"
            @update:model-value="patchJudgeRubric(String($event ?? ''))"
          />
        </UFormField>
      </template>

      <!-- Branch -->
      <template v-else-if="node.kind === 'branch'">
        <UFormField
          label="Default target"
          hint="Used when no route key matches"
        >
          <USelect
            :model-value="node.defaultTargetId ?? NONE"
            :items="targetItems"
            class="w-full"
            @update:model-value="
              patchBranch({
                defaultTargetId: !$event || $event === NONE ? undefined : String($event)
              })
            "
          />
        </UFormField>
        <div class="space-y-1">
          <p class="type-section-label text-muted">Routes</p>
          <p
            v-if="!routeEntries.length"
            class="type-supporting text-dimmed"
          >
            Draw labeled edges from this node to define routes.
          </p>
          <div
            v-for="[key, targetId] in routeEntries"
            :key="key"
            class="flex items-center justify-between gap-2 type-supporting"
          >
            <span class="font-mono text-toned truncate">{{ key }}</span>
            <span class="text-dimmed truncate font-mono text-[11px]">{{
              shortId(targetId ?? '')
            }}</span>
          </div>
        </div>
        <UFormField
          label="New edge label"
          hint="Applied to the next connection from this node"
        >
          <UInput
            :model-value="pendingBranchLabel"
            placeholder="continue / stop / approve…"
            class="w-full"
            @update:model-value="emit('pending-branch-label', String($event ?? ''))"
          />
        </UFormField>
      </template>

      <!-- Loop back -->
      <template v-else-if="node.kind === 'loop-back'">
        <UFormField label="Target node">
          <USelect
            :model-value="node.targetNodeId || NONE"
            :items="targetItems.filter((i) => i.value !== node!.id)"
            placeholder="Select target…"
            class="w-full"
            @update:model-value="
              patchLoopBack({
                targetNodeId: !$event || $event === NONE ? '' : String($event)
              })
            "
          />
        </UFormField>
        <UFormField label="Max iterations">
          <UInput
            :model-value="node.maxIterations != null ? String(node.maxIterations) : ''"
            type="number"
            placeholder="optional"
            class="w-full"
            @update:model-value="
              patchLoopBack({
                maxIterations: parseOptionalInt($event)
              })
            "
          />
        </UFormField>
      </template>

      <!-- Board source -->
      <template v-else-if="node.kind === 'board-source'">
        <UFormField
          label="Source status"
          hint="Column to pull cards from"
        >
          <USelect
            v-if="columnItems.length"
            :model-value="node.sourceStatus || NONE"
            :items="[{ label: 'Select column…', value: NONE }, ...columnItems]"
            value-key="value"
            class="w-full"
            @update:model-value="
              patchBoard({
                sourceStatus: !$event || $event === NONE ? '' : String($event)
              })
            "
          />
          <UInput
            v-else
            :model-value="node.sourceStatus"
            placeholder="todo"
            class="w-full"
            @update:model-value="patchBoard({ sourceStatus: String($event ?? '') })"
          />
        </UFormField>
        <UFormField label="Workstream">
          <UInput
            :model-value="node.workstream ?? ''"
            placeholder="optional — e.g. WS13"
            class="w-full"
            @update:model-value="patchBoard({ workstream: String($event || '') || undefined })"
          />
        </UFormField>
        <UFormField
          label="Stage statuses"
          hint="Ordered columns cards move through (comma-separated)"
        >
          <UInput
            :model-value="(node.stageStatuses ?? []).join(', ')"
            :placeholder="stagePlaceholder"
            class="w-full"
            @update:model-value="patchBoardStages(String($event ?? ''))"
          />
        </UFormField>
      </template>

      <!-- Human -->
      <template v-else-if="node.kind === 'human'">
        <UFormField label="Prompt">
          <UTextarea
            :model-value="node.prompt"
            :rows="3"
            autoresize
            class="w-full"
            @update:model-value="patchHuman({ prompt: String($event ?? '') })"
          />
        </UFormField>
      </template>

      <!-- Notify -->
      <template v-else-if="node.kind === 'notify'">
        <UFormField label="Channel">
          <USelect
            :model-value="node.channel"
            :items="notifyChannelItems"
            class="w-full"
            @update:model-value="patchNotify({ channel: String($event) as NotifyChannel })"
          />
        </UFormField>
        <UFormField label="Message">
          <UTextarea
            :model-value="node.message"
            :rows="3"
            autoresize
            class="w-full"
            @update:model-value="patchNotify({ message: String($event ?? '') })"
          />
        </UFormField>
      </template>

      <UFormField label="Entry node">
        <UCheckbox
          :model-value="isEntry"
          label="Start runs here"
          @update:model-value="emit('set-entry', Boolean($event))"
        />
      </UFormField>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  LOOP_EXECUTOR_IDS,
  LOOP_EXECUTOR_OPTIONS,
  loopExecutorOption,
  type BoardSourceNode,
  type BranchNode,
  type GuardAction,
  type GuardSpec,
  type HumanNode,
  type LoopBackNode,
  type LoopExecutorId,
  type LoopNode,
  type NotifyChannel,
  type NotifyNode,
  type Predicate,
  type PredicateKind,
  type TaskNode
} from '@shared/loop'
import { useAgentConfig } from '../../../composables/useAgentConfig'
import { useKanbanStore } from '../../../stores/kanban'
import AgentSelector from '../../shared/AgentSelector.vue'
import { kindMeta } from './nodeKinds'

const props = defineProps<{
  node: LoopNode | null
  /** Other nodes available as targets (id + label). */
  targets: Array<{ id: string; label: string }>
  entryNodeId?: string
  pendingBranchLabel: string
}>()

const emit = defineEmits<{
  update: [node: LoopNode]
  delete: []
  'set-entry': [isEntry: boolean]
  'pending-branch-label': [label: string]
}>()

/** Reka SelectItem forbids value === '' — use a sentinel for "cleared" options. */
const NONE = '__none__'

const kanban = useKanbanStore()

const meta = computed(() => kindMeta(props.node?.kind ?? 'task'))
const isEntry = computed(() => !!props.node && props.node.id === props.entryNodeId)

const columnItems = computed(() =>
  kanban.columns.map((c) => ({
    label: c.title ? `${c.title} (${c.id})` : c.id,
    value: c.id
  }))
)

const stagePlaceholder = computed(() => {
  const ids = kanban.columns.map((c) => c.id).filter((id) => id !== 'todo' && id !== 'backlog')
  return ids.length ? ids.join(', ') : 'in-progress, in-review, done'
})

const routeEntries = computed(() => {
  if (props.node?.kind !== 'branch') return [] as Array<[string, string]>
  return Object.entries(props.node.routes)
})

const targetItems = computed(() => [
  { label: '— none —', value: NONE },
  ...props.targets.map((t) => ({
    label: t.label || t.id.slice(0, 8),
    value: t.id
  }))
])

const executorItems = LOOP_EXECUTOR_OPTIONS.map((o) => ({
  label: o.label,
  value: o.id,
  description: o.description
}))

function asExecutorId(id: string | undefined | null): LoopExecutorId {
  const opt = loopExecutorOption(id)
  return opt?.id ?? LOOP_EXECUTOR_IDS.LOCAL_AGENT
}

const taskExecutorId = computed(
  (): LoopExecutorId =>
    props.node?.kind === 'task'
      ? asExecutorId(props.node.executorId)
      : LOOP_EXECUTOR_IDS.LOCAL_AGENT
)

const escalateExecutorId = computed(
  (): LoopExecutorId =>
    props.node?.kind === 'guard'
      ? asExecutorId(props.node.guard.escalateToExecutorId)
      : LOOP_EXECUTOR_IDS.LOCAL_AGENT
)

const selectedExecutor = computed(() =>
  props.node?.kind === 'task' ? loopExecutorOption(props.node.executorId) : undefined
)

const executorHint = computed(() => {
  const opt = selectedExecutor.value
  if (!opt) return 'Where this Task node runs'
  return opt.locality === 'cloud'
    ? `${opt.description} · orchestration stays local`
    : opt.description
})

const agentIdHint = computed(() => selectedExecutor.value?.agentIdHint ?? 'optional')

const { agents, getAgentById, isAgentAvailable } = useAgentConfig()

/** Delegate-capable models as `<brand>:<model>` ids (mirrors SettingsOuro). */
const delegateAgentItems = computed(() =>
  agents.value
    .filter((a) => a.brand === 'ollama' || a.brand === 'claude')
    .map((a) => {
      const available = isAgentAvailable(a)
      const brandLabel = a.brand === 'ollama' ? 'Ollama' : 'Claude'
      return {
        label: `${brandLabel} · ${a.label}${available ? '' : ' · not installed'}`,
        value: `${a.brand}:${a.model}`,
        disabled: !available
      }
    })
)

const delegateModelItems = computed(() => [
  { label: '— Delegator default —', value: NONE },
  ...delegateAgentItems.value
])

const judgeModelItems = computed(() => [
  { label: '— no judge —', value: NONE },
  ...delegateAgentItems.value
])

/**
 * Whether the Task node's effective target is a Claude agent — gates the
 * Claude-only `max` / `ultracode` effort levels (per AgentSelectorBar).
 */
const isClaudeTarget = computed(() => {
  if (props.node?.kind !== 'task') return false
  const executor = taskExecutorId.value
  if (executor === LOOP_EXECUTOR_IDS.CLAUDE_CLOUD) return true
  if (executor === LOOP_EXECUTOR_IDS.CODEX_CLOUD) return false
  const raw = props.node.agentId?.trim()
  // LocalAgentExecutor defaults to the claude brand when no agent id is set.
  if (!raw) return executor === LOOP_EXECUTOR_IDS.LOCAL_AGENT
  if (raw === 'claude' || raw.startsWith('claude:') || raw.startsWith('claude-')) return true
  return getAgentById(raw)?.brand === 'claude'
})

const effortItems = computed(() => [
  { label: '— default —', value: NONE },
  ...(['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'] as const)
    .filter((v) => isClaudeTarget.value || (v !== 'max' && v !== 'ultracode'))
    .map((v) => ({ label: v, value: v }))
])

const guardActionItems = (
  ['continue', 'pause', 'notify', 'alarm', 'escalate'] as GuardAction[]
).map((v) => ({ label: v, value: v }))

const predicateKindItems = (
  [
    'iterations',
    'wallClock',
    'tokenBudget',
    'costUsd',
    'exitCode',
    'testsPass',
    'lintErrors',
    'regex',
    'filesChanged'
  ] as PredicateKind[]
).map((v) => ({ label: v, value: v }))

const notifyChannelItems = (['toast', 'push', 'alarm'] as NotifyChannel[]).map((v) => ({
  label: v,
  value: v
}))

function shortId(id: string): string {
  return id.length > 10 ? `${id.slice(0, 8)}…` : id
}

function parseOptionalInt(raw: unknown): number | undefined {
  const n = Number(raw)
  if (!Number.isFinite(n) || String(raw).trim() === '') return undefined
  return Math.max(1, Math.floor(n))
}

function patch(partial: Partial<LoopNode>): void {
  if (!props.node) return
  emit('update', { ...props.node, ...partial } as LoopNode)
}

function patchTask(partial: Partial<TaskNode>): void {
  if (props.node?.kind !== 'task') return
  emit('update', { ...props.node, ...partial })
}

function patchGuard(partial: Partial<GuardSpec>): void {
  if (props.node?.kind !== 'guard') return
  emit('update', { ...props.node, guard: { ...props.node.guard, ...partial } })
}

function patchJudgeModel(model: string): void {
  if (props.node?.kind !== 'guard') return
  if (!model.trim()) {
    const rest: GuardSpec = {
      deterministic: props.node.guard.deterministic,
      onTrigger: props.node.guard.onTrigger
    }
    if (props.node.guard.escalateToExecutorId) {
      rest.escalateToExecutorId = props.node.guard.escalateToExecutorId
    }
    if (props.node.guard.message) rest.message = props.node.guard.message
    emit('update', { ...props.node, guard: rest })
    return
  }
  emit('update', {
    ...props.node,
    guard: {
      ...props.node.guard,
      judge: {
        model: model.trim(),
        rubric: props.node.guard.judge?.rubric ?? ''
      }
    }
  })
}

function patchJudgeRubric(rubric: string): void {
  if (props.node?.kind !== 'guard' || !props.node.guard.judge) return
  emit('update', {
    ...props.node,
    guard: {
      ...props.node.guard,
      judge: { ...props.node.guard.judge, rubric }
    }
  })
}

function defaultPredicate(kind: PredicateKind): Predicate {
  switch (kind) {
    case 'iterations':
      return { kind, max: 10 }
    case 'wallClock':
      return { kind, maxMs: 600_000 }
    case 'tokenBudget':
      return { kind, max: 100_000 }
    case 'costUsd':
      return { kind, max: 5 }
    case 'exitCode':
      return { kind, equals: 0 }
    case 'testsPass':
      return { kind }
    case 'lintErrors':
      return { kind, max: 0 }
    case 'regex':
      return { kind, pattern: '' }
    case 'filesChanged':
      return { kind }
  }
}

function addPredicate(): void {
  if (props.node?.kind !== 'guard') return
  patchGuard({
    deterministic: [...props.node.guard.deterministic, defaultPredicate('iterations')]
  })
}

function removePredicate(idx: number): void {
  if (props.node?.kind !== 'guard') return
  const next = props.node.guard.deterministic.filter((_, i) => i !== idx)
  patchGuard({ deterministic: next })
}

function setPredicateKind(idx: number, kind: PredicateKind): void {
  if (props.node?.kind !== 'guard') return
  const next = props.node.guard.deterministic.map((p, i) =>
    i === idx ? defaultPredicate(kind) : p
  )
  patchGuard({ deterministic: next })
}

function updatePredicateNum(idx: number, key: string, raw: unknown): void {
  if (props.node?.kind !== 'guard') return
  const n = Number(raw)
  if (!Number.isFinite(n)) return
  const next = props.node.guard.deterministic.map((p, i) =>
    i === idx ? ({ ...p, [key]: n } as Predicate) : p
  )
  patchGuard({ deterministic: next })
}

function updatePredicateStr(idx: number, key: string, value: string): void {
  if (props.node?.kind !== 'guard') return
  const next = props.node.guard.deterministic.map((p, i) =>
    i === idx ? ({ ...p, [key]: value } as Predicate) : p
  )
  patchGuard({ deterministic: next })
}

function patchBranch(partial: Partial<BranchNode>): void {
  if (props.node?.kind !== 'branch') return
  emit('update', { ...props.node, ...partial })
}

function patchLoopBack(partial: Partial<LoopBackNode>): void {
  if (props.node?.kind !== 'loop-back') return
  emit('update', { ...props.node, ...partial })
}

function patchBoard(partial: Partial<BoardSourceNode>): void {
  if (props.node?.kind !== 'board-source') return
  emit('update', { ...props.node, ...partial })
}

function patchBoardStages(raw: string): void {
  if (props.node?.kind !== 'board-source') return
  const stages = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  patchBoard({ stageStatuses: stages.length ? stages : undefined })
}

function patchHuman(partial: Partial<HumanNode>): void {
  if (props.node?.kind !== 'human') return
  emit('update', { ...props.node, ...partial })
}

function patchNotify(partial: Partial<NotifyNode>): void {
  if (props.node?.kind !== 'notify') return
  emit('update', { ...props.node, ...partial })
}
</script>
