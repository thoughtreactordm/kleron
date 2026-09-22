<template>
  <div class="flex flex-col gap-3">
    <!-- Prompt -->
    <div>
      <div class="mb-1 flex items-center justify-between">
        <span class="text-xs font-medium uppercase tracking-wide text-muted">Prompt</span>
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
      <span class="text-xs font-medium uppercase tracking-wide text-muted">Activity</span>
      <template
        v-for="(item, i) in stepItems"
        :key="i"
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
    </div>

    <!-- Result -->
    <div v-if="result">
      <span class="text-xs font-medium uppercase tracking-wide text-muted">Result</span>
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
function copyPrompt(): void {
  if (!prompt.value) return
  navigator.clipboard.writeText(prompt.value)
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
type StepRenderItem = { kind: 'text'; html: string } | { kind: 'group'; group: RoundGroup }

const stepItems = computed<StepRenderItem[]>(() => {
  const steps = props.steps ?? []
  const items: StepRenderItem[] = []
  let current: RoundInnerPart[] = []

  const flush = (): void => {
    if (current.length === 0) return
    for (const g of groupRoundParts(current)) items.push({ kind: 'group', group: g })
    current = []
  }

  for (const s of steps) {
    if (s.kind === 'text') {
      flush()
      if (s.text) items.push({ kind: 'text', html: htmlFor(s) })
      continue
    }
    if (s.kind === 'tool-use') {
      const toolInput =
        s.toolInput && typeof s.toolInput === 'object'
          ? (s.toolInput as Record<string, unknown>)
          : undefined
      current.push({
        type: 'tool-use',
        toolName: s.toolName ?? 'unknown',
        callId: s.callId,
        summary: s.toolName ?? s.text ?? 'Tool call',
        ...(toolInput && { toolInput })
      })
      continue
    }
    // 'tool-result'
    current.push({
      type: 'tool-result',
      callId: s.callId,
      content: s.text ?? '',
      isError: s.isError
    })
  }
  flush()
  return items
})
</script>
