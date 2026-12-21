<template>
  <!-- Conversational Familiar job update (spec-familiar-conversational-feed CF1–CF7,
       spec-familiar-polish-2 FP1): leads with Familiar prose at AgentMessage rhythm
       and tucks status, space, branch, PR, steps, and job-chat link into a single
       muted borderless receipt line underneath. -->
  <div
    v-if="familiar"
    :class="hideFamiliarAvatars ? 'group/msg' : 'group/msg flex items-start gap-3'"
  >
    <div
      v-if="!hideFamiliarAvatars"
      class="flex w-11 shrink-0 justify-center"
    >
      <FamiliarAvatar
        v-if="!grouped"
        :look="squadLook(familiar)"
        :expression="avatarExpression"
        :size="44"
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

    <div
      class="min-w-0 flex-1"
      :class="columnSpacingClass"
    >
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

      <!-- Conversational prose at full AgentMessage rhythm (no card framing when resultHtml is present) -->
      <!-- eslint-disable vue/no-v-html, vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- renderMarkdown as in AgentMessage; delegated clicks on rendered markdown links -->
      <div
        v-if="resultHtml"
        data-testid="squad-job-prose"
        class="chat-markdown chat-entrance max-w-none text-base leading-relaxed text-default"
        @click="onMarkdownClick?.($event)"
        v-html="resultHtml"
      />
      <!-- eslint-enable vue/no-v-html, vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -->

      <!-- Understated working line while a job is in flight (FP1) -->
      <div
        v-else-if="line.event === 'started'"
        data-testid="squad-job-started"
        class="flex flex-wrap items-center gap-2 text-sm leading-relaxed text-muted"
      >
        <span
          v-if="isWorking"
          data-testid="squad-live-pulse"
          class="inline-block size-1.5 shrink-0 animate-pulse rounded-full bg-primary/70"
          aria-hidden="true"
        />
        <span>{{ headline }}</span>
      </div>

      <!-- Fallback conversational line when no markdown result is present -->
      <p
        v-else
        data-testid="squad-job-headline"
        class="text-base leading-relaxed text-default"
      >
        {{ headline }}
      </p>

      <!-- Ephemeral deterministic live activity one-liner while actively working (CF6, FP1) -->
      <div
        v-if="liveActivity"
        class="flex items-center gap-1.5 text-xs text-dimmed"
      >
        <UIcon
          :name="liveActivity.icon"
          class="size-3.5 shrink-0 animate-pulse text-primary"
        />
        <span>{{ liveActivity.text }}</span>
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
          :trailing-icon="detailOpen ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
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

      <!-- Single muted, borderless inline receipt line (FP1) -->
      <div
        data-testid="squad-job-receipt"
        class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-dimmed"
      >
        <span class="inline-flex items-center gap-1">
          <UIcon
            :name="look.icon"
            class="size-3 shrink-0"
            :class="receiptIconClass"
          />
          <span>{{ look.badge }}</span>
        </span>
        <template v-if="line.spaceId">
          <span aria-hidden="true">·</span>
          <SquadSpaceChip
            :space-id="line.spaceId"
            plain
          />
        </template>
        <template v-if="effectiveBranch">
          <span aria-hidden="true">·</span>
          <span class="max-w-48 truncate font-mono">{{ effectiveBranch }}</span>
        </template>
        <template v-if="effectivePrUrl">
          <span aria-hidden="true">·</span>
          <ULink
            :href="effectivePrUrl"
            target="_blank"
            class="font-medium text-primary hover:underline"
          >
            PR
          </ULink>
        </template>
        <template v-if="steps && steps.length > 1">
          <span aria-hidden="true">·</span>
          <button
            type="button"
            :aria-expanded="stepsOpen"
            class="inline-flex items-center gap-0.5 rounded-sm text-dimmed transition-colors hover:text-muted focus-visible:text-default focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
            @click="stepsOpen = !stepsOpen"
          >
            <span>{{ steps.length }} steps</span>
            <UIcon
              :name="stepsOpen ? 'i-tabler-chevron-up' : 'i-tabler-chevron-down'"
              class="size-3"
            />
          </button>
        </template>
        <template v-if="effectiveChatId">
          <span aria-hidden="true">·</span>
          <UButton
            label="Open job chat"
            variant="link"
            color="neutral"
            size="xs"
            class="p-0 text-xs text-dimmed hover:text-primary"
            @click="squad.openJobChat(line.spaceId, effectiveChatId)"
          />
        </template>
      </div>

      <!-- Expanded lifecycle steps timeline -->
      <div
        v-if="steps && steps.length > 1 && stepsOpen"
        class="flex flex-col gap-0.5 text-xs text-dimmed"
      >
        <div
          v-for="(step, idx) in steps"
          :key="`${step.event}-${step.at}-${idx}`"
          class="flex items-center gap-2"
        >
          <span class="w-14 shrink-0 tabular-nums">{{ clockTime(step.at) }}</span>
          <span class="text-muted">{{ stepLabel(step) }}</span>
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
    class="ms-10 flex max-w-2xl flex-col gap-1 py-1"
  >
    <!-- eslint-disable vue/no-v-html, vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -- renderMarkdown as in AgentMessage -->
    <div
      v-if="resultHtml"
      data-testid="squad-job-prose"
      class="chat-markdown chat-entrance max-w-none text-base leading-relaxed text-default"
      @click="onMarkdownClick?.($event)"
      v-html="resultHtml"
    />
    <!-- eslint-enable vue/no-v-html, vuejs-accessibility/click-events-have-key-events, kleron-a11y/no-static-element-interactions -->
    <div
      v-else
      class="flex items-center gap-2 text-sm"
    >
      <UIcon
        :name="look.icon"
        class="size-4 shrink-0"
        :class="receiptIconClass"
      />
      <span
        class="min-w-0 flex-1 truncate text-default"
        :title="headline"
        >{{ headline }}</span
      >
    </div>
    <div
      data-testid="squad-job-receipt"
      class="flex flex-wrap items-center gap-x-1.5 text-xs text-dimmed"
    >
      <span>{{ look.badge }}</span>
      <span aria-hidden="true">·</span>
      <span
        class="tabular-nums"
        :title="fullDateTime(line.at)"
        >{{ clockTime(line.at) }}</span
      >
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
import { useChatEmbed } from '@renderer/composables/useChatEmbed'
import { useFamiliarLiveActivity } from '@renderer/composables/useFamiliarLiveActivity'
import { squadLook } from '@renderer/composables/useSquadCard'
import { useSquadThreads } from '@renderer/composables/useSquadThreads'
import { useSettingsStore } from '@renderer/stores/settings'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import type { ChatDensity } from '@shared/settings/schema'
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
  /** Delegated click handler for `.chat-markdown` wrappers (file refs etc.). */
  onMarkdownClick?: (event: MouseEvent) => void
}>()

const squad = useSquadThreads()
const settingsStore = useSettingsStore()
const squadStatus = useSquadStatusStore()
const { hideFamiliarAvatars = false } = useChatEmbed()

/** Match AgentMessage.vue vertical rhythm; keep understated `started` rows compact. */
const columnSpacingClass = computed(() => {
  if (props.line.event === 'started' && !resultHtml.value) return 'flex flex-col gap-1'
  const density = (settingsStore.get('chat.density') as ChatDensity) ?? 'cozy'
  if (density === 'spacious') return 'flex flex-col gap-4'
  if (density === 'cozy') return 'flex flex-col gap-3'
  return 'flex flex-col gap-2'
})

watch(
  () => props.line.event,
  (event) => {
    if (event === 'asked' || event === 'started') squadStatus.ensureLoaded()
  },
  { immediate: true }
)

const openAsks = computed(() => matchingOpenAsksForLine(props.line, squadStatus.asks))

const LOOK: Record<SquadJobLineEvent, { icon: string; badge: string }> = {
  started: { icon: 'i-tabler-loader-2', badge: 'Working' },
  'in-review': { icon: 'i-tabler-git-pull-request', badge: 'In review' },
  done: { icon: 'i-tabler-circle-check', badge: 'Done' },
  stuck: { icon: 'i-tabler-alert-octagon', badge: 'Stuck' },
  asked: { icon: 'i-tabler-alert-circle', badge: 'Waiting on you' },
  steered: { icon: 'i-tabler-corner-down-right', badge: 'Steered' },
  'taken-over': { icon: 'i-tabler-hand-stop', badge: 'You took over' },
  'checks-failed': { icon: 'i-tabler-rotate', badge: 'Checks failed' }
}

const isWorking = computed(() => {
  if (props.line.event !== 'started') return false
  const running = squadStatus.statusFor(props.line.familiar)?.job
  return running?.id === props.line.jobId
})

const parkedJob = computed(() => {
  if (props.line.event !== 'started' || isWorking.value) return null
  return squadStatus.parkedFor(props.line.familiar).find((j) => j.id === props.line.jobId) ?? null
})

const look = computed(() => {
  if (props.line.event === 'started' && !isWorking.value) {
    if (parkedJob.value) {
      return {
        icon: 'i-tabler-player-pause',
        badge: parkedJob.value.parkedBy === 'pause' ? 'Paused' : 'Parked'
      }
    }
    return { icon: 'i-tabler-player-play', badge: 'Started' }
  }
  return LOOK[props.line.event]
})

const receiptIconClass = computed(() => {
  if (isWorking.value) return 'animate-spin text-dimmed'
  if (parkedJob.value) return 'text-warning'
  if (props.line.event === 'stuck') return 'text-error'
  if (props.line.event === 'asked' || props.line.event === 'checks-failed') return 'text-warning'
  return 'text-dimmed'
})

const avatarExpression = computed((): FamiliarExpression => {
  switch (props.line.event) {
    case 'started':
      return isWorking.value ? 'working' : parkedJob.value ? 'asleep' : 'idle'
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

/** Conversational markdown reply for completed or in-review jobs (R30, FP1). */
const resultHtml = computed(() =>
  (props.line.event === 'done' || props.line.event === 'in-review') && props.line.note?.trim()
    ? renderMarkdown(props.line.note)
    : ''
)

/** Expandable failure digest for `checks-failed` lines (SH10, SH11). */
const failureDetail = computed(() =>
  props.line.event === 'checks-failed' && props.line.detail?.trim() ? props.line.detail.trim() : ''
)

const failureHeadline = computed(() => failureDetail.value.split('\n')[0] || 'Show failure details')

const headline = computed(() => {
  const { event, title, note } = props.line
  if (event === 'started') {
    if (isWorking.value) return `Working on ${title}…`
    if (parkedJob.value) {
      return parkedJob.value.parkedBy === 'pause' ? `Paused ${title}.` : `Parked ${title}.`
    }
    return `Started ${title}.`
  }
  if (event === 'in-review') {
    return effectivePrUrl.value
      ? `Ready for review — opened a PR for ${title}.`
      : `Ready for review on ${title}.`
  }
  if (event === 'done') return `Wrapped up ${title}.`
  if (event === 'asked') return note ?? title
  if (event === 'steered') return `Steered ${title}: ${note ?? ''}`
  if (event === 'stuck') return note ? `Hit a snag on ${title}: ${note}` : `Got stuck on ${title}.`
  if (event === 'checks-failed') {
    return note ? `Checks failed on ${title} — ${note}` : `Checks failed on ${title} — retrying.`
  }
  if (event === 'taken-over') return `Handed ${title} over to you.`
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
