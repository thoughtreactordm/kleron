<template>
  <div>
    <!-- Prompt -->
    <div class="chat-card-section">
      <div class="chat-card-section-label">
        <span
          class="chat-card-section-icon"
          aria-hidden="true"
        >
          <UIcon name="i-tabler-message" />
        </span>
        <span class="chat-card-section-text">Prompt</span>
        <IconButton
          v-if="prompt"
          :label="isCopied ? 'Copied!' : 'Copy prompt'"
          :icon="isCopied ? 'i-tabler-check' : 'i-tabler-copy'"
          size="xs"
          variant="ghost"
          color="neutral"
          class="ml-auto"
          @click="copyPrompt"
        />
      </div>
      <template v-if="prompt">
        <pre
          class="chat-card-pre"
          :class="{ 'chat-card-pre--expanded': promptExpanded || !promptIsLong }"
          >{{ prompt }}</pre>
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
      class="chat-card-section flex flex-col gap-1.5"
    >
      <div class="chat-card-section-label">
        <span
          class="chat-card-section-icon"
          aria-hidden="true"
        >
          <UIcon name="i-tabler-activity" />
        </span>
        <span class="chat-card-section-text">Activity</span>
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

      <KleronListFooter
        v-model:expanded="showAllActivity"
        :hidden-count="hiddenStepCount"
        :clipped="false"
        noun="steps"
      />
    </div>

    <!-- Result -->
    <template v-if="!props.hideResult">
      <div
        v-if="result"
        class="chat-card-section"
      >
        <div class="chat-card-section-label">
          <span
            class="chat-card-section-icon"
            aria-hidden="true"
          >
            <UIcon name="i-tabler-circle-check" />
          </span>
          <span class="chat-card-section-text">Result</span>
        </div>
        <div
          class="chat-markdown text-sm"
          v-html="resultHtml"
        />
      </div>
      <div
        v-else-if="status === 'failed'"
        class="chat-card-section chat-card-section--error"
      >
        <p class="text-xs text-error">Failed — no result returned.</p>
      </div>
      <div
        v-else-if="status === 'abandoned'"
        class="chat-card-section"
      >
        <p class="text-xs italic text-muted">
          {{
            props.task?.lostWhile
              ? LOST_DELEGATE_TEXT[props.task.lostWhile]
              : 'Stopped waiting — Kleron is no longer tracking this task; it may still be running.'
          }}
        </p>
      </div>
      <div
        v-else-if="status === 'untracked'"
        class="chat-card-section"
      >
        <p class="text-xs italic text-muted">
          Not tracked in this session (e.g. after a reload) — showing the recorded prompt only.
        </p>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import IconButton from '@renderer/components/shared/IconButton.vue'
import { computed, ref } from 'vue'
import { renderMarkdown } from '@renderer/utils/markdown'
import { copyToClipboard } from '@renderer/utils/clipboard'
import RoundGroupView from './RoundGroupView.vue'
import KleronListFooter from './kleron/KleronListFooter.vue'
import {
  createStepItemsBuilder,
  type StepRenderItem
} from '@renderer/composables/subagentStepItems'
import { LOST_DELEGATE_TEXT, type SubagentStatus } from '@renderer/composables/useSubagentStatus'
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
  hideResult?: boolean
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
// Built incrementally: each appended step costs the same however long the list is.
const NO_STEPS: SubagentStep[] = []
const buildStepItems = createStepItemsBuilder(htmlFor)
const stepItems = computed<StepRenderItem[]>(() => buildStepItems(props.steps ?? NO_STEPS))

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

const hiddenStepCount = computed(() =>
  Math.max(0, stepItems.value.length - visibleStepItems.value.length)
)
</script>
