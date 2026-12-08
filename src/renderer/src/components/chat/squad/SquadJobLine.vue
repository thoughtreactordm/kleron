<template>
  <!-- Row 1: what happened. Row 2: where it runs and the ways into it. -->
  <div
    class="ms-10 flex max-w-2xl flex-col gap-1 rounded-lg border border-default bg-muted px-2.5 py-1.5"
  >
    <div class="flex items-center gap-2">
      <UIcon
        :name="look.icon"
        class="size-4 shrink-0"
        :class="look.iconClass"
      />
      <span
        class="min-w-0 flex-1 truncate text-sm text-default"
        :title="text"
        >{{ text }}</span
      >
      <span
        class="shrink-0 text-xs tabular-nums text-dimmed"
        :title="fullDateTime(line.at)"
        >{{ clockTime(line.at) }}</span
      >
      <UBadge
        :label="look.badge"
        :color="look.color"
        variant="subtle"
        size="sm"
        class="shrink-0"
      />
    </div>
    <!-- eslint-disable vue/no-v-html -- renderMarkdown, as the thread renders a reply -->
    <div
      v-if="resultHtml"
      class="chat-markdown ms-6 max-w-none text-sm text-default"
      v-html="resultHtml"
    />
    <!-- eslint-enable vue/no-v-html -->
    <UCollapsible
      v-if="failureDetail"
      v-model:open="detailOpen"
      class="ms-6"
    >
      <UButton
        :label="failureHeadline"
        color="neutral"
        variant="ghost"
        size="xs"
        :trailing-icon="detailOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
        class="max-w-full justify-start px-1 text-left text-xs text-muted"
        :ui="{ label: 'truncate' }"
      />
      <template #content>
        <pre
          class="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-elevated p-2 font-mono text-xs text-muted"
          >{{ failureDetail }}</pre>
      </template>
    </UCollapsible>
    <div
      v-if="hasDetails"
      class="ms-6 flex min-w-0 items-center gap-2"
    >
      <SquadSpaceChip
        v-if="line.spaceId"
        :space-id="line.spaceId"
      />
      <span
        v-if="line.branch && showBranch"
        class="min-w-0 truncate font-mono text-xs text-muted"
        >{{ line.branch }}</span
      >
      <span class="flex-1" />
      <ULink
        v-if="line.prUrl"
        :href="line.prUrl"
        target="_blank"
        class="shrink-0 text-xs font-medium text-primary"
      >
        PR
      </ULink>
      <UButton
        v-if="line.chatId"
        label="Open job chat"
        variant="link"
        color="primary"
        size="sm"
        class="shrink-0 p-0"
        @click="squad.openJobChat(line.spaceId, line.chatId)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * A job line in a Familiar's thread (WS37-8, spec-familiar-squad R25): a job
 * started, opened a PR, ended, got stuck, handed something back, or was
 * steered. It links the job chat and any PR, and keeps those links through the
 * thread's compaction.
 */
import { computed, ref } from 'vue'
import type { SquadJobLine, SquadJobLineEvent } from '@shared/familiar/squadThread'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { renderMarkdown } from '@renderer/utils/markdown'
import { clockTime, fullDateTime } from '@renderer/utils/chatTimeMarks'
import SquadSpaceChip from './SquadSpaceChip.vue'

const props = defineProps<{ line: SquadJobLine }>()

const squad = useSquadThreads()

type BadgeColor = 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info'

const LOOK: Record<
  SquadJobLineEvent,
  { icon: string; iconClass: string; badge: string; color: BadgeColor }
> = {
  started: { icon: 'i-lucide-play', iconClass: 'text-success', badge: 'Started', color: 'success' },
  'in-review': {
    icon: 'i-lucide-git-pull-request',
    iconClass: 'text-info',
    badge: 'In review',
    color: 'info'
  },
  done: {
    icon: 'i-lucide-circle-check',
    iconClass: 'text-success',
    badge: 'Done',
    color: 'success'
  },
  stuck: {
    icon: 'i-lucide-octagon-alert',
    iconClass: 'text-error',
    badge: 'Stuck',
    color: 'error'
  },
  asked: {
    icon: 'i-lucide-circle-alert',
    iconClass: 'text-warning',
    badge: 'Waiting on you',
    color: 'warning'
  },
  steered: {
    icon: 'i-lucide-corner-down-right',
    iconClass: 'text-muted',
    badge: 'Steered',
    color: 'neutral'
  },
  'taken-over': {
    icon: 'i-lucide-hand',
    iconClass: 'text-muted',
    badge: 'You took over',
    color: 'neutral'
  },
  'checks-failed': {
    icon: 'i-lucide-rotate-ccw',
    iconClass: 'text-warning',
    badge: 'Checks failed',
    color: 'warning'
  }
}

const look = computed(() => LOOK[props.line.event])
const detailOpen = ref(false)

/** What a job with no card found, in the thread where you read it (R30). */
const resultHtml = computed(() =>
  props.line.event === 'done' && props.line.note ? renderMarkdown(props.line.note) : ''
)

/** Expandable failure digest for `checks-failed` lines (SH10, SH11). */
const failureDetail = computed(() =>
  props.line.event === 'checks-failed' && props.line.detail?.trim() ? props.line.detail.trim() : ''
)

const failureHeadline = computed(() => failureDetail.value.split('\n')[0] || 'Show failure details')

/** The branch says where a job works: worth showing when it starts. */
const showBranch = computed(() => props.line.event === 'started')

const hasDetails = computed(
  () =>
    !!(
      props.line.spaceId ||
      props.line.prUrl ||
      props.line.chatId ||
      (props.line.branch && showBranch.value)
    )
)

const text = computed(() => {
  const { event, title, note } = props.line
  if (event === 'asked') return note ?? title
  if (event === 'steered') return `You told “${title}”: ${note ?? ''}`
  if (event === 'stuck' && note) return `${title}: ${note}`
  if (event === 'checks-failed') return note ? `${title} · ${note}` : `${title} · Checks failed`
  return title
})
</script>
