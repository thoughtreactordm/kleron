<template>
  <div class="flex flex-col gap-3">
    <!-- Prompt -->
    <div>
      <div class="mb-1 flex items-center justify-between">
        <span class="text-xs font-medium uppercase tracking-wide text-muted">Parent asked</span>
        <UButton
          v-if="prompt"
          :icon="isCopied ? 'i-lucide-check' : 'i-lucide-copy'"
          size="xs"
          variant="ghost"
          color="neutral"
          @click="copyPrompt"
        />
      </div>
      <template v-if="prompt">
        <pre
          class="overflow-auto whitespace-pre-wrap break-words rounded-md bg-elevated p-2 font-mono text-xs leading-relaxed text-muted"
          :class="!promptExpanded && promptIsLong ? 'max-h-24' : 'max-h-56'"
          >{{ prompt }}</pre
        >
        <UButton
          v-if="promptIsLong"
          :label="promptExpanded ? 'Show less' : 'Show more'"
          size="xs"
          variant="link"
          color="neutral"
          class="mt-1 px-0"
          @click="promptExpanded = !promptExpanded"
        />
      </template>
      <p
        v-else
        class="text-xs italic text-muted"
      >
        No prompt captured.
      </p>
    </div>

    <!-- Activity (steps), reusing the same tool-card / reasoning rendering as the main round. -->
    <div
      v-if="stepItems.length"
      class="flex flex-col gap-1.5"
    >
      <div class="flex items-center justify-between">
        <span class="text-xs font-medium uppercase tracking-wide text-muted">Activity</span>
        <span
          v-if="stepItems.length > MAX_VISIBLE_ACTIVITY"
          class="text-xs text-dimmed tabular-nums"
        >
          {{ stepItems.length }} steps
        </span>
      </div>
      <template
        v-for="item in visibleStepItems"
        :key="item.key"
      >
        <div
          v-if="item.kind === 'text'"
          class="chat-markdown text-sm"
          v-html="item.html"
        />
        <RoundGroupView
          v-else
          :group="item.group"
          :streaming="isRunning"
        />
      </template>

      <div
        v-if="stepItems.length > MAX_VISIBLE_ACTIVITY"
        class="flex justify-center pt-1"
      >
        <UButton
          variant="ghost"
          color="neutral"
          size="xs"
          :icon="showAllActivity ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          :label="
            showAllActivity
              ? 'Show fewer steps'
              : `Show all ${stepItems.length} steps (${stepItems.length - visibleStepItems.length} hidden)`
          "
          class="text-xs text-muted hover:text-default"
          @click="showAllActivity = !showAllActivity"
        />
      </div>
    </div>

    <!-- Result -->
    <div v-if="result">
      <span class="text-xs font-medium uppercase tracking-wide text-muted">Subagent replied</span>
      <div
        class="chat-markdown mt-1 text-sm"
        v-html="resultHtml"
      />
    </div>
    <p
      v-else-if="status === 'failed'"
      class="text-xs text-error"
    >
      Failed — no result returned.
    </p>
    <p
      v-else-if="status === 'abandoned'"
      class="text-xs italic text-muted"
    >
      Stopped waiting — Kleron is no longer tracking this task; it may still be running.
    </p>
    <p
      v-else-if="status === 'untracked'"
      class="text-xs italic text-muted"
    >
      Not tracked in this session (e.g. after a reload) — showing the recorded prompt only.
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { renderMarkdown } from '@renderer/utils/markdown'
import { copyToClipboard } from '@renderer/utils/clipboard'
import RoundGroupView from './RoundGroupView.vue'
import {
  groupRoundParts,
  type RoundGroup,
  type RoundInnerPart
} from '@renderer/composables/useMessageSegments'
import type { SubagentStatus } from '@renderer/composables/useSubagentStatus'
import type { BackgroundTask, SubagentStep } from '@shared/streamEvents'

/**
 * A subagent's prompt, activity and result — the body of both ChatSubagentCard
 * and SubagentModal. `fallbackPrompt` is the prompt parsed from the persisted
 * tool-use input, shown when there is no tracked task.
 */
const props = defineProps<{
  task?: BackgroundTask
  steps?: SubagentStep[]
  fallbackPrompt?: string
}>()

const status = computed<SubagentStatus>(() => props.task?.status ?? 'untracked')
const isRunning = computed(() => status.value === 'running')
const prompt = computed(() => props.task?.subagent?.prompt ?? props.fallbackPrompt)
const result = computed(() => props.task?.subagent?.result)
const resultHtml = computed(() => (result.value ? renderMarkdown(result.value) : ''))

// A step never changes once appended, so its markdown is rendered once, not per re-render.
const stepHtml = new WeakMap<SubagentStep, string>()
function htmlFor(step: SubagentStep): string {
  let html = stepHtml.get(step)
  if (html === undefined) {
    html = renderMarkdown(step.text ?? '')
    stepHtml.set(step, html)
  }
  return html
}

// ── Copy prompt ──────────────────────────────────────────────────────────────
const isCopied = ref(false)
let copyTimeout: ReturnType<typeof setTimeout> | null = null
async function copyPrompt(): Promise<void> {
  if (!prompt.value) return
  const success = await copyToClipboard(prompt.value)
  if (!success) return
  isCopied.value = true
  if (copyTimeout) clearTimeout(copyTimeout)
  copyTimeout = setTimeout(() => {
    isCopied.value = false
  }, 2000)
}

const PROMPT_LINE_THRESHOLD = 8
const promptExpanded = ref(false)
const promptIsLong = computed(() => (prompt.value?.split('\n').length ?? 0) > PROMPT_LINE_THRESHOLD)

// ── Steps → the same round-part shapes RoundGroupView already renders ────────
type StepRenderItem =
  | { key: string; kind: 'text'; html: string }
  | { key: string; kind: 'group'; group: RoundGroup }

const stepItems = computed<StepRenderItem[]>(() => {
  const steps = props.steps ?? []
  const items: StepRenderItem[] = []
  let current: { part: RoundInnerPart; sourceIndex: number }[] = []

  const flush = (): void => {
    if (current.length === 0) return
    const parts = current.map((c) => c.part)
    for (const g of groupRoundParts(parts)) {
      let key: string | undefined
      if (g.kind === 'tool-card' && g.toolUse.callId) {
        key = g.toolUse.callId
      } else if (g.kind === 'tool-result' && g.part.callId) {
        key = g.part.callId
      }
      if (!key) {
        const targetPart = g.kind === 'tool-card' ? g.toolUse : g.part
        const found = current.find((c) => c.part === targetPart)
        const srcIdx = found !== undefined ? found.sourceIndex : items.length
        key = `step-${srcIdx}`
      }
      items.push({ key, kind: 'group', group: g })
    }
    current = []
  }

  for (let i = 0; i < steps.length; i++) {
    const s = steps[i]
    if (s.kind === 'text') {
      flush()
      if (s.text) {
        const key = s.callId || `step-${i}`
        items.push({ key, kind: 'text', html: htmlFor(s) })
      }
      continue
    }
    if (s.kind === 'tool-use') {
      const toolInput =
        s.toolInput && typeof s.toolInput === 'object'
          ? (s.toolInput as Record<string, unknown>)
          : undefined
      current.push({
        part: {
          type: 'tool-use',
          toolName: s.toolName ?? 'unknown',
          callId: s.callId,
          summary: s.toolName ?? s.text ?? 'Tool call',
          ...(toolInput && { toolInput })
        },
        sourceIndex: i
      })
      continue
    }
    // 'tool-result'
    current.push({
      part: {
        type: 'tool-result',
        callId: s.callId,
        content: s.text ?? '',
        isError: s.isError
      },
      sourceIndex: i
    })
  }
  flush()
  return items
})

const MAX_VISIBLE_ACTIVITY = 5
const showAllActivity = ref(false)

const visibleStepItems = computed<StepRenderItem[]>(() => {
  if (stepItems.value.length <= MAX_VISIBLE_ACTIVITY || showAllActivity.value) {
    return stepItems.value
  }
  // While running, keep first 4 items + active/last item so current activity is always visible
  if (isRunning.value && stepItems.value.length > MAX_VISIBLE_ACTIVITY) {
    return [
      ...stepItems.value.slice(0, MAX_VISIBLE_ACTIVITY - 1),
      stepItems.value[stepItems.value.length - 1]
    ]
  }
  return stepItems.value.slice(0, MAX_VISIBLE_ACTIVITY)
})
</script>
