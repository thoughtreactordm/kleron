<template>
  <div
    class="min-w-0"
    :class="
      surface === 'modal'
        ? 'flex flex-col gap-6'
        : surface === 'drawer'
          ? 'flex flex-col gap-4'
          : ''
    "
  >
    <div :class="sectionClass">
      <div :class="labelRowClass">
        <span
          :class="labelIconWrapClass"
          aria-hidden="true"
        >
          <UIcon
            name="i-tabler-message"
            :class="isSpacious ? 'size-3.5' : undefined"
          />
        </span>
        <span :class="labelTextClass">Prompt</span>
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
        <div
          v-if="isSpacious"
          class="rounded-lg border border-muted bg-elevated/50 px-3.5 py-2.5"
        >
          <pre
            class="m-0 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-muted"
            :class="promptExpanded || !promptIsLong ? 'max-h-72' : 'max-h-36'"
            >{{ prompt }}</pre>
        </div>
        <pre
          v-else
          class="chat-card-pre"
          :class="{ 'chat-card-pre--expanded': promptExpanded || !promptIsLong }"
          >{{ prompt }}</pre>
        <UButton
          v-if="promptIsLong"
          :label="promptExpanded ? 'Show less' : 'Show more'"
          size="xs"
          variant="link"
          color="neutral"
          class="mt-1.5 px-0"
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
      :class="[
        sectionClass,
        isSpacious ? 'flex flex-col gap-2.5 border-t border-muted pt-5' : 'flex flex-col gap-1.5'
      ]"
    >
      <div :class="labelRowClass">
        <span
          :class="labelIconWrapClass"
          aria-hidden="true"
        >
          <UIcon
            name="i-tabler-activity"
            :class="isSpacious ? 'size-3.5' : undefined"
          />
        </span>
        <span :class="labelTextClass">Activity</span>
      </div>
      <template
        v-for="item in visibleStepItems"
        :key="item.key"
      >
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- delegated clicks on copy buttons and file refs in rendered markdown -->
        <div
          v-if="item.kind === 'text'"
          class="chat-markdown min-w-0"
          :class="{ 'chat-markdown-compact': !isSpacious }"
          @click="onMarkdownClick"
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

    <template v-if="!props.hideResult">
      <div
        v-if="result"
        :class="[sectionClass, isSpacious && 'border-t border-muted pt-5']"
      >
        <div :class="labelRowClass">
          <span
            :class="labelIconWrapClass"
            aria-hidden="true"
          >
            <UIcon
              name="i-tabler-circle-check"
              :class="isSpacious ? 'size-3.5' : undefined"
            />
          </span>
          <span :class="labelTextClass">Result</span>
        </div>
        <!-- eslint-disable-next-line vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- delegated clicks on copy buttons and file refs in rendered markdown -->
        <div
          class="chat-markdown min-w-0"
          :class="{ 'chat-markdown-compact': !isSpacious }"
          @click="onMarkdownClick"
          v-html="resultHtml"
        />
      </div>
      <div
        v-else-if="status === 'failed'"
        :class="[
          sectionClass,
          isSpacious ? 'border-t border-muted pt-4' : 'chat-card-section--error'
        ]"
      >
        <p class="text-xs text-error">Failed — no result returned.</p>
      </div>
      <div
        v-else-if="status === 'abandoned'"
        :class="[sectionClass, isSpacious && 'border-t border-muted pt-4']"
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
        :class="[sectionClass, isSpacious && 'border-t border-muted pt-4']"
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
import { notifyError } from '@renderer/utils/notifyError'
import { openExternal } from '@renderer/utils/openExternal'
import { useFileOpen } from '@renderer/composables/useFileOpen'
import { useChatFileRoots } from '@renderer/composables/chatFileRoots'
import RoundGroupView from './RoundGroupView.vue'
import KleronListFooter from './kleron/KleronListFooter.vue'
import {
  createStepItemsBuilder,
  type StepRenderItem
} from '@renderer/composables/subagentStepItems'
import { LOST_DELEGATE_TEXT, type SubagentStatus } from '@renderer/composables/useSubagentStatus'
import type { BackgroundTask, SubagentStep } from '@shared/streamEvents'

/**
 * A subagent's prompt, activity and result — the body of ChatSubagentCard,
 * ChatSubagentDrawer and SubagentModal. `fallbackPrompt` is the prompt parsed
 * from the persisted tool-use input, shown when there is no tracked task.
 */
const props = withDefaults(
  defineProps<{
    task?: BackgroundTask
    steps?: SubagentStep[]
    fallbackPrompt?: string
    hideResult?: boolean
    /** `'card'` keeps compact inline-card padding; `'drawer'` and `'modal'` use chat spacing. */
    surface?: 'card' | 'drawer' | 'modal'
  }>(),
  {
    surface: 'card'
  }
)

const isSpacious = computed(() => props.surface === 'modal' || props.surface === 'drawer')
const sectionClass = computed(() => (isSpacious.value ? 'min-w-0' : 'chat-card-section min-w-0'))
const labelRowClass = computed(() =>
  isSpacious.value ? 'mb-2.5 flex items-center gap-1.5 text-muted' : 'chat-card-section-label'
)
const labelIconWrapClass = computed(() =>
  isSpacious.value ? 'inline-flex shrink-0 items-center' : 'chat-card-section-icon'
)
const labelTextClass = computed(() =>
  isSpacious.value ? 'type-section-label' : 'chat-card-section-text'
)

const { openChatFile } = useFileOpen()
const fileRoots = useChatFileRoots()

function reportCopyFailed(): void {
  notifyError({
    title: "Couldn't copy to the clipboard",
    description: 'The clipboard refused the write. Select the text and copy it by hand.'
  })
}

/** Handle copy buttons, file-ref pills, and external links inside rendered markdown. */
function onMarkdownClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (!target) return

  const copyBtn = target.closest<HTMLElement>('.code-copy-btn')
  if (copyBtn) {
    event.preventDefault()
    event.stopPropagation()
    const pre = copyBtn.closest('.code-block-wrapper')?.querySelector('pre')
    const codeEl = pre?.querySelector('code') ?? pre
    if (codeEl) {
      void copyToClipboard(codeEl.textContent?.trim() ?? '').then((ok) => {
        if (ok) {
          copyBtn.classList.add('code-copy-btn--copied')
          setTimeout(() => copyBtn.classList.remove('code-copy-btn--copied'), 2000)
        } else {
          reportCopyFailed()
        }
      })
    }
    return
  }

  const refEl = target.closest<HTMLElement>('.chat-file-ref')
  if (refEl?.dataset.path) {
    event.preventDefault()
    event.stopPropagation()
    const line = refEl.dataset.line ? parseInt(refEl.dataset.line, 10) : undefined
    void openChatFile(refEl.dataset.path, {
      ...(line && Number.isFinite(line) ? { line } : {}),
      roots: fileRoots()
    })
    return
  }

  const anchor = target.closest<HTMLAnchorElement>('a[href]')
  if (anchor) {
    try {
      const url = new URL(anchor.href)
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        event.preventDefault()
        event.stopPropagation()
        void openExternal(url.toString())
      }
    } catch {
      // malformed link — fall through
    }
  }
}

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

const isCopied = ref(false)
let copyTimeout: ReturnType<typeof setTimeout> | null = null
async function copyPrompt(): Promise<void> {
  if (!prompt.value) return
  const success = await copyToClipboard(prompt.value)
  if (!success) {
    reportCopyFailed()
    return
  }
  isCopied.value = true
  if (copyTimeout) clearTimeout(copyTimeout)
  copyTimeout = setTimeout(() => {
    isCopied.value = false
  }, 2000)
}

const PROMPT_LINE_THRESHOLD = 8
const promptExpanded = ref(false)
const promptIsLong = computed(() => (prompt.value?.split('\n').length ?? 0) > PROMPT_LINE_THRESHOLD)

// Steps use the same round-part shapes RoundGroupView renders. They are built incrementally, so
// each appended step costs the same however long the list is.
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
