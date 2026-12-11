<template>
  <!-- Conversational Familiar job update (spec-familiar-conversational-feed CF1, CF2, CF4, CF6, CF7):
       40px FamiliarAvatar + Name · time header (suppressed when grouped under the
       previous Familiar post), readable update text, ephemeral live one-liner
       while working, and a clean borderless metadata strip with expandable steps. -->
  <div
    v-if="familiar"
    class="group/msg flex items-start gap-3 px-2"
  >
    <div class="flex w-10 shrink-0 justify-center">
      <FamiliarAvatar
        v-if="!grouped"
        :look="squadLook(familiar)"
        :expression="avatarExpression"
        :size="40"
        :badge="false"
        class="mt-0.5"
      />
      <span
        v-else
        class="pt-1 type-micro tabular-nums text-dimmed opacity-0 transition-opacity group-hover/msg:opacity-100"
        :title="fullDateTime(line.at)"
      >
        {{ shortClock }}
      </span>
    </div>

    <div class="flex min-w-0 flex-1 flex-col gap-1.5">
      <div
        v-if="!grouped"
        class="flex flex-wrap items-baseline gap-2"
      >
        <span class="type-item-title text-highlighted">{{ familiar.name }}</span>
        <span
          class="text-xs tabular-nums text-dimmed"
          :title="fullDateTime(line.at)"
        >
          {{ clockTime(line.at) }}<template v-if="effectiveModel"> · {{ effectiveModel }}</template>
        </span>
      </div>

      <!-- Conversational headline / result prose -->
      <p
        v-if="!resultHtml"
        class="text-sm leading-relaxed text-default"
      >
        {{ headline }}
      </p>
      <!-- eslint-disable vue/no-v-html -- renderMarkdown, as the thread renders a reply -->
      <div
        v-else
        class="chat-markdown max-w-none text-sm leading-relaxed text-default"
        v-html="resultHtml"
      />
      <!-- eslint-enable vue/no-v-html -->

      <!-- Ephemeral deterministic live activity one-liner while actively working (CF6) -->
      <div
        v-if="liveActivity"
        class="flex items-center gap-1.5 text-xs text-muted"
      >
        <UIcon
          :name="liveActivity.icon"
          class="size-3.5 shrink-0 text-primary"
        />
        <span class="italic">{{ liveActivity.text }}</span>
      </div>

      <!-- Expandable failure digest for checks-failed (SH10, SH11) -->
      <UCollapsible
        v-if="failureDetail"
        v-model:open="detailOpen"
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

      <!-- Inline quick-reply action chips for open asks (CF5) -->
      <SquadAskQuickActions
        v-if="openAsks.length"
        :asks="openAsks"
        :line="line"
      />

      <!-- Clean, borderless inline job metadata strip (CF4) -->
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-xs">
        <UBadge
          :label="look.badge"
          :color="look.color"
          :icon="look.icon"
          variant="subtle"
          size="xs"
          :ui="isWorking ? { leadingIcon: 'animate-spin' } : undefined"
        />
        <SquadSpaceChip
          v-if="line.spaceId"
          :space-id="line.spaceId"
        />
        <span
          v-if="effectiveBranch"
          class="max-w-48 truncate font-mono text-dimmed"
          >{{ effectiveBranch }}</span
        >
        <ULink
          v-if="effectivePrUrl"
          :href="effectivePrUrl"
          target="_blank"
          class="font-medium text-primary"
        >
          PR
        </ULink>
        <button
          v-if="steps && steps.length > 1"
          type="button"
          :aria-expanded="stepsOpen"
          class="inline-flex items-center gap-0.5 rounded-sm text-dimmed transition-colors hover:text-muted focus-visible:text-default focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
          @click="stepsOpen = !stepsOpen"
        >
          <UIcon
            :name="stepsOpen ? 'i-lucide-chevron-down' : 'i-lucide-chevron-right'"
            class="size-3"
          />
          <span>{{ steps.length }} steps</span>
        </button>
        <template v-if="effectiveChatId">
          <span class="text-dimmed">·</span>
          <UButton
            label="Open job chat"
            variant="link"
            color="neutral"
            size="xs"
            class="p-0 text-xs text-muted hover:text-primary"
            @click="squad.openJobChat(line.spaceId, effectiveChatId)"
          />
        </template>
      </div>

      <!-- Expanded lifecycle steps timeline -->
      <div
        v-if="steps && steps.length > 1 && stepsOpen"
        class="flex flex-col gap-1 pt-0.5 text-xs text-muted"
      >
        <div
          v-for="(step, idx) in steps"
          :key="`${step.event}-${step.at}-${idx}`"
          class="flex items-center gap-2"
        >
          <span class="w-14 shrink-0 tabular-nums text-dimmed">{{ clockTime(step.at) }}</span>
          <span>{{ stepLabel(step) }}</span>
        </div>
      </div>

      <!-- Hover feedback bar + pinned reactions (CF7) -->
      <SquadFeedbackBar
        v-if="msg"
        :msg="msg"
        :familiar="familiar"
      />
    </div>
  </div>

  <!-- Fallback when rendered without a Familiar context -->
  <div
    v-else
    class="ms-10 flex max-w-2xl flex-col gap-1 py-1 text-sm"
  >
    <div class="flex items-center gap-2">
      <UIcon
        :name="look.icon"
        class="size-4 shrink-0"
        :class="look.iconClass"
      />
      <span
        class="min-w-0 flex-1 truncate text-default"
        :title="headline"
        >{{ headline }}</span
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
  </div>
</template>

<script setup lang="ts">
/**
 * A job update in a Familiar's thread (WS37-8, spec-familiar-conversational-feed
 * CF1, CF2, CF4, CF6, CF7): rendered in the Familiar's voice with its 40px
 * avatar, a borderless metadata strip, expandable lifecycle steps, and an
 * ephemeral deterministic live activity one-liner while actively working.
 */
import { computed, ref, watch } from 'vue'
import { matchingOpenAsksForLine } from '@shared/familiar/squadFeed'
import type {
  SquadJobLine,
  SquadJobLineEvent,
  SquadRosterEntry
} from '@shared/familiar/squadThread'
import type { FamiliarExpression } from '@renderer/components/panels/familiar/avatar/kit'
import FamiliarAvatar from '@renderer/components/panels/familiar/avatar/FamiliarAvatar.vue'
import { useFamiliarLiveActivity } from '@renderer/composables/useFamiliarLiveActivity'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import type { ChatMessage } from '@renderer/types'
import { renderMarkdown } from '@renderer/utils/markdown'
import { clockTime, fullDateTime } from '@renderer/utils/chatTimeMarks'
import SquadSpaceChip from './SquadSpaceChip.vue'
import SquadFeedbackBar from './SquadFeedbackBar.vue'
import SquadAskQuickActions from './SquadAskQuickActions.vue'

const props = defineProps<{
  line: SquadJobLine
  familiar?: SquadRosterEntry | null
  grouped?: boolean
  steps?: SquadJobLine[]
  msg?: ChatMessage
}>()

const squad = useSquadThreads()
const squadStatus = useSquadStatusStore()

watch(
  () => props.line.event,
  (event) => {
    if (event === 'asked') squadStatus.ensureLoaded()
  },
  { immediate: true }
)

const openAsks = computed(() => matchingOpenAsksForLine(props.line, squadStatus.asks))

type BadgeColor = 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info'

const LOOK: Record<
  SquadJobLineEvent,
  { icon: string; iconClass: string; badge: string; color: BadgeColor }
> = {
  started: {
    icon: 'i-lucide-loader-circle',
    iconClass: 'text-success',
    badge: 'Working',
    color: 'success'
  },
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

const isWorking = computed(() => {
  if (props.line.event !== 'started') return false
  const running = squadStatus.statusFor(props.line.familiar)?.job
  return !running || running.id === props.line.jobId
})

const look = computed(() => {
  if (props.line.event === 'started' && !isWorking.value) {
    return {
      icon: 'i-lucide-play',
      iconClass: 'text-success',
      badge: 'Started',
      color: 'success' as BadgeColor
    }
  }
  return LOOK[props.line.event]
})

const avatarExpression = computed((): FamiliarExpression => {
  switch (props.line.event) {
    case 'started':
      return isWorking.value ? 'working' : 'idle'
    case 'done':
    case 'in-review':
      return 'done'
    case 'asked':
    case 'stuck':
    case 'checks-failed':
      return 'needs'
    default:
      return 'idle'
  }
})

const shortClock = computed(() => clockTime(props.line.at).replace(/\s?[AP]M$/i, ''))
const detailOpen = ref(false)
const stepsOpen = ref(false)

/** Keep branch/chatId/prUrl/model from earlier folded steps if the latest event omitted them. */
const effectiveBranch = computed(
  () => props.line.branch ?? props.steps?.find((s) => s.branch)?.branch
)
const effectiveModel = computed(
  () =>
    props.line.model ??
    props.steps
      ?.slice()
      .reverse()
      .find((s) => s.model)?.model
)
const effectivePrUrl = computed(
  () =>
    props.line.prUrl ??
    props.steps
      ?.slice()
      .reverse()
      .find((s) => s.prUrl)?.prUrl
)
const effectiveChatId = computed(
  () =>
    props.line.chatId ??
    props.steps
      ?.slice()
      .reverse()
      .find((s) => s.chatId)?.chatId
)

const liveActivity = useFamiliarLiveActivity(
  () => effectiveChatId.value,
  () => isWorking.value
)

/** What a job with no card found, in the thread where you read it (R30). */
const resultHtml = computed(() =>
  props.line.event === 'done' && props.line.note ? renderMarkdown(props.line.note) : ''
)

/** Expandable failure digest for `checks-failed` lines (SH10, SH11). */
const failureDetail = computed(() =>
  props.line.event === 'checks-failed' && props.line.detail?.trim() ? props.line.detail.trim() : ''
)

const failureHeadline = computed(() => failureDetail.value.split('\n')[0] || 'Show failure details')

const headline = computed(() => {
  const { event, title, note } = props.line
  if (event === 'started') return `Picked up “${title}” — working on it now.`
  if (event === 'in-review') {
    return effectivePrUrl.value
      ? `Wrapped up “${title}” and opened a PR for your review.`
      : `Wrapped up “${title}” and moved it to review.`
  }
  if (event === 'done') return `Finished “${title}”.`
  if (event === 'asked') return note ?? title
  if (event === 'steered') return `Steered “${title}”: ${note ?? ''}`
  if (event === 'stuck')
    return note ? `Hit a snag on “${title}”: ${note}` : `Got stuck on “${title}”.`
  if (event === 'checks-failed') {
    return note
      ? `Checks failed on “${title}” — ${note}`
      : `Checks failed on “${title}” — retrying.`
  }
  if (event === 'taken-over') return `Handed “${title}” over to you.`
  return title
})

function stepLabel(step: SquadJobLine): string {
  switch (step.event) {
    case 'started':
      return step.branch ? `Started in worktree ${step.branch}` : 'Started job'
    case 'in-review':
      return step.prUrl ? 'Opened PR · moved to In Review' : 'Moved to In Review'
    case 'done':
      return 'Finished'
    case 'checks-failed':
      return step.note ?? 'Checks failed · retrying'
    case 'stuck':
      return step.note ? `Stuck: ${step.note}` : 'Stuck'
    case 'asked':
      return step.note ?? 'Waiting on you'
    case 'taken-over':
      return 'Handed over to you'
    case 'steered':
      return step.note ? `Steered: ${step.note}` : 'Steered'
  }
}
</script>
