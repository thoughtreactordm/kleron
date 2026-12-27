<template>
  <UChatReasoning
    v-if="group.kind === 'thinking'"
    class="chat-entrance"
    :text="group.part.text"
    :streaming="streaming"
    icon="i-tabler-brain"
    :ui="{
      trigger: 'group flex w-full items-center gap-1.5 text-muted text-sm min-w-0',
      leading: 'inline-flex size-4 shrink-0 items-center justify-center',
      leadingIcon: 'block size-3.5',
      label: 'truncate leading-none'
    }"
  />

  <template v-else-if="group.kind === 'tool-card' && subagentCards.length > 0">
    <ChatSubagentCard
      v-for="(card, cIdx) in subagentCards"
      :key="cIdx"
      class="chat-entrance"
      :spec="card.spec"
      :task="card.task"
      :steps="card.steps"
      :first-run="card.firstRun"
      :await-result="card.firstRun ? undefined : group.awaitResult"
    />
  </template>

  <ChatChecksCard
    v-else-if="group.kind === 'tool-card' && checkCard"
    class="chat-entrance"
    :run-id="checkCard.runId"
    :fallback="checkCard.fallback"
  />

  <ChatToolCard
    v-else-if="group.kind === 'tool-card'"
    class="chat-entrance"
    :tool-use="group.toolUse"
    :result="group.result"
    :thinking="group.thinking"
    :streaming="streaming"
    :keep-expanded="keepExpanded"
  />

  <UChatTool
    v-else-if="group.kind === 'tool-result' && group.part.content"
    class="chat-entrance"
    :text="formatToolResultHeader(group.part)"
    :icon="group.part.isError ? 'i-tabler-circle-x' : 'i-tabler-circle-check'"
    :ui="group.part.isError ? { leadingIcon: 'text-error', label: 'text-error' } : undefined"
  >
    <ToolResultBody
      :blocks="
        parseToolResult(group.part.content, { toolName: '', truncated: group.part.truncated })
      "
      :is-error="group.part.isError"
      :exit-code="extractExitCode(group.part)"
      class="rounded bg-elevated p-2"
    />
  </UChatTool>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { RoundGroup } from '@renderer/composables/useMessageSegments'
import {
  subagentSpecsFromToolUse,
  isDelegateToolName,
  delegateJobIdFromToolResult,
  type SubagentSpec
} from '@renderer/composables/useSubagentSpecs'
import { useBackgroundTasksStore } from '@renderer/stores/backgroundTasks'
import { useChecksStore } from '@renderer/stores/checks'
import { useTaskBindingsStore } from '@renderer/stores/taskBindings'
import { useChatConversation } from '@renderer/composables/useChatConversation'
import type { BackgroundTask, SubagentStep } from '@shared/streamEvents'
import { parseToolResult } from '@renderer/utils/toolResultBlocks'
import { extractExitCode, formatToolResultHeader } from '@renderer/utils/toolResultAttribution'
import ChatChecksCard from './ChatChecksCard.vue'
import ChatToolCard from './ChatToolCard.vue'
import ToolResultBody from './ToolResultBody.vue'
import ChatSubagentCard from './ChatSubagentCard.vue'
import { checkToolKind, parseCheckToolCall, type ParsedCheckToolCall } from './checkToolCard'

const props = defineProps<{
  group: RoundGroup
  streaming: boolean
  /** When true, tool-card bodies stay open after the turn finishes (spacious). */
  keepExpanded?: boolean
}>()

const backgroundTasksStore = useBackgroundTasksStore()
const checksStore = useChecksStore()
const taskBindingsStore = useTaskBindingsStore()
const { conversationId } = useChatConversation()

const boundCardIds = computed(() => taskBindingsStore.taskIdsForConversation(conversationId.value))

interface CheckCardData {
  runId: string | null
  fallback: ParsedCheckToolCall
}

/**
 * Render `kleron_run_checks` and check-starting `kleron_task_in_review` calls
 * as live `ChatChecksCard`s (C8). Once a tool result arrives, `runId` anchors
 * permanently to the returned run; while still in flight, correlate against
 * active runs owned by this conversation (or its bound card).
 */
const checkCard = computed<CheckCardData | null>(() => {
  if (props.group.kind !== 'tool-card') return null
  const { toolUse, result } = props.group
  const kind = checkToolKind(toolUse.toolName)
  if (!kind) return null

  const parsed = parseCheckToolCall(toolUse, result)

  // While in flight without a result, correlate with live in-flight runs.
  if (!result) {
    const liveRuns = checksStore.inFlightRunsForConversation(
      conversationId.value,
      boundCardIds.value
    )
    if (kind === 'task_in_review') {
      const liveVerify =
        liveRuns.find((r) => r.trigger === 'verify') ??
        liveRuns.find((r) => r.cardId !== null && boundCardIds.value.has(r.cardId))
      if (!liveVerify) return null
      return {
        runId: liveVerify.id,
        fallback: {
          tool: 'task_in_review',
          runId: liveVerify.id,
          trigger: 'verify',
          status: liveVerify.status,
          cardId: liveVerify.cardId,
          cardTitle: null,
          startedAt: liveVerify.startedAt,
          checks: liveVerify.checks
        }
      }
    }

    if (!parsed) return null
    const liveMatch =
      (parsed.runId ? checksStore.runs[parsed.runId] : null) ??
      liveRuns.find((r) => r.trigger === 'tool') ??
      liveRuns[0] ??
      null
    return {
      runId: parsed.runId ?? liveMatch?.id ?? null,
      fallback: parsed
    }
  }

  if (!parsed) return null
  return {
    runId: parsed.runId,
    fallback: parsed
  }
})

interface SubagentCardData {
  spec: SubagentSpec
  task?: BackgroundTask
  /** The job this call started, when `task` is a later run of it. */
  firstRun?: BackgroundTask
  steps: SubagentStep[]
}

/**
 * A tool-card group whose tool call spawned one or more subagents (Claude
 * native `Agent`/`Task`, Antigravity `invoke_subagent`, `kleron_delegate`)
 * renders as N `ChatSubagentCard`s instead of the plain `ChatToolCard` — see
 * docs/plans/subagent-visibility-all-brands.md. `spec` is always available
 * (parsed from the persisted tool-use input); `task`/`steps` come from the
 * live/retained background-tasks store when correlation succeeds, and are
 * left undefined/empty otherwise (rendered as "untracked" by the card).
 */
const subagentCards = computed<SubagentCardData[]>(() => {
  if (props.group.kind !== 'tool-card') return []
  const toolUse = props.group.toolUse
  const specs = subagentSpecsFromToolUse(toolUse.toolName, toolUse.toolInput)
  if (specs.length === 0) return []
  const convId = conversationId.value

  // kleron_delegate: the jobId only appears in the tool RESULT (the immediate
  // { jobId, model, status: 'started' } ack), never the tool-use input.
  if (isDelegateToolName(toolUse.toolName)) {
    const jobId = delegateJobIdFromToolResult(props.group.result?.content)
    const task = jobId ? backgroundTasksStore.latestRun(convId, jobId) : undefined
    return [
      {
        spec: specs[0],
        task,
        firstRun:
          jobId && task?.id !== jobId
            ? backgroundTasksStore.subagentTask(convId, jobId)
            : undefined,
        steps: task ? backgroundTasksStore.subagentSteps(convId, task.id) : []
      }
    ]
  }

  // Claude native / Antigravity: every child of this call shares the same
  // spawning toolUseId; zip the store's tasks with the parsed specs by arrival
  // order (both come from the same spawn, in the same order).
  const tasks = backgroundTasksStore.subagentsForCall(convId, toolUse.callId)
  return specs.map((spec, i) => {
    const task = tasks[i]
    return { spec, task, steps: task ? backgroundTasksStore.subagentSteps(convId, task.id) : [] }
  })
})
</script>
