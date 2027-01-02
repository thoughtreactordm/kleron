<template>
  <!-- Conversational Familiar job update: it leads with Familiar prose at AgentMessage rhythm and
       tucks status, space, branch, PR, steps, and job-chat link into a single muted borderless
       receipt line underneath. -->
  <div
    v-if="familiar"
    :class="showFamiliarGutter ? 'group/msg flex items-start gap-3' : 'group/msg'"
  >
    <div
      v-if="showFamiliarGutter"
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
        class="flex flex-wrap items-center gap-1.5"
      >
        <FamiliarAvatar
          v-if="showCompactFamiliarAvatar"
          :look="squadLook(familiar)"
          :expression="avatarExpression"
          :size="20"
          :badge="false"
          class="shrink-0"
        />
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

      <div
        v-else
        data-testid="squad-job-headline"
        class="flex flex-wrap items-center gap-2 leading-relaxed"
        :class="isProminent ? 'text-base text-default' : 'text-sm text-default'"
      >
        <span
          v-if="isWorking"
          data-testid="squad-live-pulse"
          class="inline-block size-1.5 shrink-0 animate-pulse rounded-full bg-primary/70"
          aria-hidden="true"
        />
        <span>{{ headline }}</span>
      </div>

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

      <SquadAskQuickActions
        v-if="openAsks.length"
        :asks="openAsks"
        :line="line"
      />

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
        <template v-if="hasDetails">
          <span aria-hidden="true">·</span>
          <button
            type="button"
            data-testid="squad-job-details-toggle"
            :aria-expanded="stepsOpen"
            class="inline-flex items-center gap-0.5 rounded-sm text-dimmed transition-colors hover:text-muted focus-visible:text-default focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
            @click="stepsOpen = !stepsOpen"
          >
            <span>{{ detailsToggleLabel }}</span>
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

      <div
        v-if="hasDetails && stepsOpen"
        data-testid="squad-job-details"
        class="flex flex-col gap-1 text-xs text-dimmed"
      >
        <div
          v-if="line.spaceId || effectiveBranch || elapsedLabel"
          class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
        >
          <SquadSpaceChip
            v-if="line.spaceId"
            :space-id="line.spaceId"
            plain
          />
          <template v-if="effectiveBranch">
            <span
              v-if="line.spaceId"
              aria-hidden="true"
              >·</span
            >
            <span class="max-w-48 truncate font-mono">{{ effectiveBranch }}</span>
          </template>
          <template v-if="elapsedLabel">
            <span
              v-if="line.spaceId || effectiveBranch"
              aria-hidden="true"
              >·</span
            >
            <span class="tabular-nums">{{ elapsedLabel }}</span>
          </template>
        </div>
        <div
          v-if="steps && steps.length > 1"
          class="flex flex-col gap-0.5"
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
      </div>

      <SquadFeedbackBar
        v-if="msg"
        :msg="msg"
        :familiar="familiar"
      />
    </div>
  </div>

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
 * A job update in a Familiar's thread, leading with concise first-person prose, collapsible
 * secondary metadata and steps, and live activity across active lifecycle states.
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
const { hideFamiliarAvatars = false, popover = false } = useChatEmbed()
const showFamiliarGutter = computed(() => !hideFamiliarAvatars && !popover)
const showCompactFamiliarAvatar = computed(() => !hideFamiliarAvatars && popover)

const LIVE_EVENTS = new Set<SquadJobLineEvent>(['started', 'asked', 'checks-failed'])

/** Prominent blocks are reserved for completed prose, asks, blockers, and check retries. */
const isProminent = computed(
  () =>
    Boolean(resultHtml.value) ||
    props.line.event === 'asked' ||
    props.line.event === 'stuck' ||
    props.line.event === 'checks-failed'
)

/** Match AgentMessage.vue vertical rhythm; keep routine status rows compact. */
const columnSpacingClass = computed(() => {
  if (!isProminent.value) return 'flex flex-col gap-1'
  const density = (settingsStore.get('chat.density') as ChatDensity) ?? 'cozy'
  if (density === 'spacious') return 'flex flex-col gap-4'
  if (density === 'cozy') return 'flex flex-col gap-3'
  return 'flex flex-col gap-2'
})

watch(
  () => props.line.event,
  (event) => {
    if (LIVE_EVENTS.has(event)) squadStatus.ensureLoaded()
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
  steered: { icon: 'i-tabler-corner-down-right', badge: 'Sent' },
  'taken-over': { icon: 'i-tabler-hand-stop', badge: 'You took over' },
  'checks-failed': { icon: 'i-tabler-rotate', badge: 'Retrying checks' }
}

const runningJob = computed(() => {
  const running = squadStatus.statusFor(props.line.familiar)?.job
  return running?.id === props.line.jobId ? running : null
})

const isWorking = computed(() => LIVE_EVENTS.has(props.line.event) && runningJob.value !== null)

const parkedJob = computed(() => {
  if (!LIVE_EVENTS.has(props.line.event) || isWorking.value) return null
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
  if (props.line.event === 'checks-failed' && !isWorking.value) {
    return { icon: 'i-tabler-rotate', badge: 'Checks failed' }
  }
  return LOOK[props.line.event]
})

const receiptIconClass = computed(() => {
  if (isWorking.value && props.line.event === 'started') return 'animate-spin text-dimmed'
  if (isWorking.value && props.line.event === 'checks-failed') return 'animate-spin text-warning'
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
      return openAsks.value.length > 0 ? 'needs' : isWorking.value ? 'working' : 'needs'
    case 'checks-failed':
      return isWorking.value ? 'working' : 'needs'
    case 'stuck':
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

function formatElapsed(ms: number): string {
  if (ms < 1000) return ''
  const secs = Math.round(ms / 1000)
  if (secs < 60) return `${secs}s`
  const mins = Math.floor(secs / 60)
  const remSecs = secs % 60
  if (mins < 60) return remSecs > 0 ? `${mins}m ${remSecs}s` : `${mins}m`
  const hours = Math.floor(mins / 60)
  const remMins = mins % 60
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`
}

const elapsedLabel = computed(() => {
  if (props.steps && props.steps.length > 1) {
    const startAt = props.steps[0].at
    const endAt = props.steps[props.steps.length - 1].at
    return formatElapsed(Math.max(0, endAt - startAt))
  }
  const startedAt = runningJob.value?.startedAt
  if (isWorking.value && startedAt) {
    return formatElapsed(Math.max(0, Date.now() - startedAt))
  }
  return ''
})

const hasDetails = computed(() =>
  Boolean(
    props.line.spaceId ||
    effectiveBranch.value ||
    elapsedLabel.value ||
    (props.steps && props.steps.length > 1)
  )
)

const detailsToggleLabel = computed(() =>
  props.steps && props.steps.length > 1 ? `${props.steps.length} steps` : 'Details'
)

const liveActivity = useFamiliarLiveActivity(
  () => effectiveChatId.value,
  () => isWorking.value
)

/** Conversational markdown reply for completed or in-review jobs. */
const resultHtml = computed(() =>
  (props.line.event === 'done' || props.line.event === 'in-review') && props.line.note?.trim()
    ? renderMarkdown(props.line.note)
    : ''
)

/** Expandable failure digest for `checks-failed` lines. */
const failureDetail = computed(() =>
  props.line.event === 'checks-failed' && props.line.detail?.trim() ? props.line.detail.trim() : ''
)

const failureHeadline = computed(() => failureDetail.value.split('\n')[0] || 'Show failure details')

const headline = computed(() => {
  const { event, title, note } = props.line
  if (event === 'started') {
    if (isWorking.value) return `On ${title} now.`
    if (parkedJob.value) {
      return parkedJob.value.parkedBy === 'pause' ? `Paused ${title}.` : `Parked ${title}.`
    }
    return `Started ${title}.`
  }
  if (event === 'in-review') {
    return effectivePrUrl.value
      ? `Opened a PR for ${title} — ready for review.`
      : `Ready for review on ${title}.`
  }
  if (event === 'done') return `Wrapped up ${title}.`
  if (event === 'asked') return note ?? `Need your input on ${title}.`
  if (event === 'steered') {
    return note ? `Passed along to ${title}: ${note}` : `Passed along to ${title}.`
  }
  if (event === 'stuck') return note ? `Hit a snag on ${title}: ${note}` : `Hit a snag on ${title}.`
  if (event === 'checks-failed') {
    return note
      ? `Checks tripped on ${title} (${note}) — retrying.`
      : `Checks tripped on ${title} — retrying.`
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
