<template>
  <FamiliarMessage
    :id="card.id"
    v-model:open="detailsOpen"
    :text="voice.text"
    :run-id="card.runId ?? undefined"
    :note="embed ? '' : voice.note"
    :at="latest.at"
    :ask="voice.ask"
    :lead="lead"
    :expression="cardExpression(card)"
  >
    <!-- What the message is about: the run, chain, PR, brief or schedule -->
    <FamiliarEmbed
      v-if="embed"
      :title="embed.title"
      :tag="embed.tag"
      :status="embed.status"
      :ask="voice.ask"
    >
      <!-- A chain's cards: merged, the one it's on, the rest -->
      <div
        v-if="feedChain"
        class="space-y-1"
      >
        <div
          v-if="feedChain.total <= MAX_PIPS"
          class="flex items-center gap-1"
          :aria-label="`${feedChain.merged} of ${feedChain.total} merged`"
        >
          <span
            v-for="pip in feedChain.total"
            :key="pip"
            :class="['h-1.5 w-4 rounded-full', pipClass(pip - 1)]"
          />
        </div>
        <UProgress
          v-else
          :model-value="feedChain.merged"
          :max="feedChain.total"
          color="success"
          size="xs"
        />
        <p class="text-muted">
          {{ feedChain.merged }} of {{ feedChain.total }} merged<template
            v-if="feedChain.current && isLiveChain"
          >
            · now
            <span class="font-medium text-default"
              >{{ feedChain.current.ref ? `${feedChain.current.ref} ` : ''
              }}{{ feedChain.current.title }}</span
            ></template
          >
        </p>
      </div>
      <!-- The brief: its narrative, then the Details -->
      <FamiliarBriefBody
        v-if="digestBrief"
        :brief="digestBrief"
      />
      <p
        v-if="embed.summary"
        class="line-clamp-3 text-muted"
      >
        {{ embed.summary }}
      </p>
      <div
        v-if="chips.length"
        class="flex flex-wrap gap-1.5"
      >
        <UBadge
          v-for="chip in chips"
          :key="chip.label"
          :icon="chip.icon"
          :label="chip.label"
          color="neutral"
          variant="soft"
          size="sm"
          :class="chip.mono && 'font-mono'"
        />
      </div>

      <!-- Your replies -->
      <template
        v-if="hasReplies"
        #footer
      >
        <template v-if="item?.kind === 'run'">
          <UButton
            v-if="item.actions.includes('resume')"
            label="Resume"
            icon="i-lucide-play"
            variant="soft"
            v-bind="REPLY_BUTTON"
            :loading="actions.isBusy(`run:${item.run.id}`)"
            @click="actions.resumeRun(item.run)"
          />
          <UButton
            v-if="item.actions.includes('continue')"
            label="Continue in chat"
            icon="i-lucide-messages-square"
            color="neutral"
            variant="outline"
            v-bind="REPLY_BUTTON"
            :disabled="actions.isBusy(`run:${item.run.id}`)"
            @click="actions.continueInChat(item.run)"
          />
          <UButton
            v-if="item.actions.includes('discard')"
            label="Discard"
            icon="i-lucide-trash-2"
            color="error"
            variant="outline"
            v-bind="REPLY_BUTTON"
            :disabled="actions.isBusy(`run:${item.run.id}`)"
            @click="actions.discardRun(item.run)"
          />
        </template>
        <template v-else-if="item?.kind === 'chain'">
          <UButton
            v-if="item.actions.includes('retry')"
            label="Retry"
            icon="i-lucide-rotate-ccw"
            variant="soft"
            v-bind="REPLY_BUTTON"
            :loading="actions.isBusy(item.id)"
            @click="actions.retryChainStep(item)"
          />
          <UButton
            v-if="item.actions.includes('discard-retry')"
            label="Discard changes and retry"
            icon="i-lucide-eraser"
            color="error"
            variant="outline"
            v-bind="REPLY_BUTTON"
            :disabled="actions.isBusy(item.id)"
            @click="actions.retryChainStep(item, { discardChanges: true })"
          />
          <UButton
            v-if="item.actions.includes('continue')"
            label="Continue in chat"
            icon="i-lucide-messages-square"
            color="neutral"
            variant="outline"
            v-bind="REPLY_BUTTON"
            :disabled="actions.isBusy(item.id) || actions.isBusy(`run:${item.run.id}`)"
            @click="actions.continueInChat(item.run)"
          />
          <UTooltip
            v-if="item.actions.includes('skip-card')"
            :text="skipBlockedReason"
            :disabled="!skipBlockedReason"
          >
            <UButton
              label="Skip card"
              icon="i-lucide-skip-forward"
              color="neutral"
              variant="soft"
              size="xs"
              :disabled="actions.isBusy(item.id) || item.dependents.length > 0"
              @click="actions.skipChainStep(item)"
            />
          </UTooltip>
          <UButton
            v-if="item.actions.includes('stop-chain')"
            label="Stop chain"
            icon="i-lucide-square"
            color="error"
            variant="outline"
            v-bind="REPLY_BUTTON"
            :disabled="actions.isBusy(item.id)"
            @click="actions.stopChain(item)"
          />
        </template>
        <template v-else-if="item?.kind === 'episode'">
          <UButton
            v-if="item.actions.includes('mark-done')"
            label="Mark landed cards Done"
            icon="i-lucide-check-check"
            variant="soft"
            v-bind="REPLY_BUTTON"
            :loading="actions.isBusy(item.id)"
            @click="actions.markLandedDone(item)"
          />
          <UButton
            v-if="item.actions.includes('retry')"
            label="Retry"
            icon="i-lucide-rotate-ccw"
            variant="soft"
            v-bind="REPLY_BUTTON"
            :loading="actions.isBusy(item.id)"
            @click="actions.retryLanding(item)"
          />
          <UButton
            v-if="item.chain.landing?.pr"
            :label="`Open PR #${item.chain.landing.pr.number}`"
            icon="i-lucide-git-pull-request"
            color="neutral"
            variant="outline"
            v-bind="REPLY_BUTTON"
            @click="openPr(item.chain.landing.pr.url)"
          />
          <UButton
            v-if="item.actions.includes('stop-chain')"
            label="Stop chain"
            icon="i-lucide-square"
            color="error"
            variant="outline"
            v-bind="REPLY_BUTTON"
            :disabled="actions.isBusy(item.id)"
            @click="actions.stopChain(item)"
          />
        </template>
        <template v-else-if="item?.kind === 'catch-up'">
          <UButton
            v-if="item.actions.includes('run-now')"
            label="Run now"
            icon="i-lucide-play"
            variant="soft"
            v-bind="REPLY_BUTTON"
            :loading="actions.isBusy(`catch-up:${item.offer.sourceId}`)"
            @click="actions.runCatchUp(item.offer)"
          />
          <UButton
            v-if="item.actions.includes('skip')"
            label="Skip"
            icon="i-lucide-skip-forward"
            color="neutral"
            variant="outline"
            v-bind="REPLY_BUTTON"
            :disabled="actions.isBusy(`catch-up:${item.offer.sourceId}`)"
            @click="actions.skipCatchUp(item.offer)"
          />
        </template>
        <template v-else-if="card.kind === 'digest'">
          <UButton
            label="Read brief"
            icon="i-lucide-newspaper"
            color="neutral"
            variant="outline"
            v-bind="REPLY_BUTTON"
            @click="readBrief"
          />
          <UButton
            v-if="card.pinned"
            label="Mark read"
            icon="i-lucide-check"
            color="neutral"
            variant="outline"
            v-bind="REPLY_BUTTON"
            @click="markRead"
          />
        </template>
      </template>
    </FamiliarEmbed>

    <!-- What the run made or found -->
    <FamiliarAttachments :attachments="attachments" />

    <!-- The quieter controls, on hover -->
    <template #tools>
      <UTooltip text="Details">
        <UButton
          icon="i-lucide-panel-bottom-open"
          color="neutral"
          variant="ghost"
          size="xs"
          aria-label="Details"
          @click="detailsOpen = !detailsOpen"
        />
      </UTooltip>
      <UTooltip
        v-if="card.runId"
        text="Timeline"
      >
        <UButton
          icon="i-lucide-activity"
          color="neutral"
          variant="ghost"
          aria-label="Timeline"
          size="xs"
          @click="familiar.showRun(card.runId)"
        />
      </UTooltip>
      <UTooltip
        v-if="card.run && isSteerable(card.run)"
        text="Steer…"
      >
        <UButton
          icon="i-lucide-message-square-share"
          color="neutral"
          variant="ghost"
          aria-label="Steer…"
          size="xs"
          @click="familiar.tellFamiliar({ runId: card.run.id })"
        />
      </UTooltip>
      <template v-if="feedChain">
        <UTooltip
          v-if="isLiveChain"
          text="Steer…"
        >
          <UButton
            icon="i-lucide-message-square-share"
            color="neutral"
            variant="ghost"
            aria-label="Steer…"
            size="xs"
            @click="familiar.tellFamiliar({ chainId: feedChain.chain.id })"
          />
        </UTooltip>
        <UTooltip text="Show chain">
          <UButton
            icon="i-lucide-link"
            color="neutral"
            variant="ghost"
            aria-label="Show chain"
            size="xs"
            @click="openFamiliarChains()"
          />
        </UTooltip>
        <template
          v-if="feedChain.chain.status === 'running' || feedChain.chain.status === 'waiting'"
        >
          <UTooltip
            v-if="feedChain.chain.pausedAt"
            text="Resume chain"
          >
            <UButton
              icon="i-lucide-play"
              color="neutral"
              variant="ghost"
              aria-label="Resume chain"
              size="xs"
              :loading="actions.isBusy(chainKey(feedChain.chain))"
              @click="actions.resumeChain(feedChain.chain)"
            />
          </UTooltip>
          <UTooltip
            v-else
            text="Pause chain"
          >
            <UButton
              icon="i-lucide-pause"
              color="neutral"
              variant="ghost"
              aria-label="Pause chain"
              size="xs"
              :loading="actions.isBusy(chainKey(feedChain.chain))"
              @click="actions.pauseChain(feedChain.chain)"
            />
          </UTooltip>
        </template>
        <UTooltip
          v-if="isLiveChain && !item?.actions.includes('stop-chain')"
          text="Stop chain"
        >
          <UButton
            icon="i-lucide-square"
            color="error"
            variant="ghost"
            aria-label="Stop chain"
            size="xs"
            :disabled="actions.isBusy(chainKey(feedChain.chain))"
            @click="actions.stopChain({ id: chainKey(feedChain.chain), chain: feedChain.chain })"
          />
        </UTooltip>
      </template>
    </template>

    <!-- Details: the update in full and what's behind it -->
    <template #details>
      <p class="type-supporting text-dimmed">
        {{ AUTHOR_SAYS[latest.author]
        }}{{ latest.summarized ? ` (summarized by ${latest.summarized.model})` : '' }}
      </p>
      <p class="type-item-title text-highlighted break-words">{{ latest.headline }}</p>
      <FamiliarMarkdown
        v-if="latest.body"
        :text="latest.body"
        :run-id="card.runId ?? undefined"
        class="chat-markdown text-sm break-words"
      />
      <p
        v-if="latest.next"
        class="type-supporting text-muted"
      >
        <span class="text-dimmed">Next:</span> {{ latest.next }}
      </p>

      <p
        v-for="fact in facts"
        :key="fact.text"
        class="type-supporting break-words text-muted"
        :class="fact.mono && 'font-mono'"
      >
        {{ fact.text }}
      </p>

      <UCollapsible
        v-if="fullOutput"
        class="space-y-1.5"
      >
        <UButton
          label="Full output"
          color="neutral"
          variant="link"
          size="xs"
          trailing-icon="i-lucide-chevron-down"
          class="group px-0"
          :ui="COLLAPSE_BUTTON_UI"
        />
        <template #content>
          <pre
            class="max-h-64 overflow-auto rounded-md bg-default p-2 font-mono text-xs whitespace-pre-wrap break-all"
            >{{ fullOutput }}</pre
          >
        </template>
      </UCollapsible>

      <!-- Earlier updates, approvals already decided and settled step runs: one line each -->
      <ul
        v-if="history.length"
        class="space-y-1"
      >
        <li
          v-for="line in history"
          :key="line.key"
          class="type-supporting flex items-baseline gap-2 text-muted"
        >
          <span class="shrink-0 text-dimmed tabular-nums">{{ timeAgo(line.at) }}</span>
          <FamiliarMarkdown
            :text="line.text"
            :run-id="line.runId ?? undefined"
            class="chat-markdown min-w-0 flex-1 break-words [&_p]:inline"
          />
          <UButton
            v-if="line.runId"
            label="Run"
            trailing-icon="i-lucide-arrow-up-right"
            color="neutral"
            variant="link"
            size="xs"
            class="shrink-0 p-0"
            @click="familiar.showRun(line.runId)"
          />
        </li>
      </ul>
    </template>
  </FamiliarMessage>
</template>

<script setup lang="ts">
/**
 * One card in the Summary feed (spec-familiar-summary S4, S5, S7) as a
 * message from Familiar: a run's living card, a chain landing's card
 * (spec-familiar-chains §4.8) with its progress, a missed schedule, the
 * brief's digest. A Tell Familiar… request is FamiliarRequestCard. familiarVoice says it in the
 * first person and the avatar wears its face; an embed carries what it's
 * about (status, workstream, branches, a chain's pips) with your replies in
 * its footer. The quieter controls sit in the hover toolbar, and the author's
 * update and earlier ones open under Details. FamiliarInbox threads its
 * approvals and step runs after it.
 */
import { computed, ref } from 'vue'
import type { FamiliarCardAuthor, FamiliarFeedCard } from '@shared/familiar/types'
import { cardAttachments, runAgentLabel } from '@shared/familiar/types'
import { describeSlot } from '@shared/familiar/wallClock'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { useKanbanStore } from '@renderer/stores/kanban'
import { chainKey, useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { openFamiliarChains } from '@renderer/composables/useFamiliarCommands'
import { familiarRunBadge } from '@renderer/composables/useCardWorktree'
import { formatCostCompact } from '@renderer/components/agents/runFormat'
import { timeAgo } from '@renderer/utils/timeAgo'
import { notifyError } from '@renderer/utils/notifyError'
import FamiliarAttachments from './FamiliarAttachments.vue'
import FamiliarBriefBody from './FamiliarBriefBody.vue'
import FamiliarEmbed from './FamiliarEmbed.vue'
import FamiliarMessage from './FamiliarMessage.vue'
import { cardExpression } from './avatar/expression'
import {
  chainBadge,
  chainSpend,
  COLLAPSE_BUTTON_UI,
  isSteerable,
  REPLY_BUTTON,
  type BadgeColor
} from './familiarFormat'
import { approvalVoice, cardVoice } from './familiarVoice'
import { useFamiliarLabels } from './useFamiliarLabels'
import FamiliarMarkdown from './FamiliarMarkdown.vue'

const props = withDefaults(
  defineProps<{
    card: FamiliarFeedCard
    /** This run's approvals already decided; pending ones are their own messages. */
    approvals?: FamiliarFeedCard[]
    /** A chain card's step runs that no longer need anything. */
    settledSteps?: FamiliarFeedCard[]
    /** First of a run of Familiar's messages. */
    lead?: boolean
  }>(),
  { approvals: () => [], settledSteps: () => [] }
)

/** Whose words Details shows. */
const AUTHOR_SAYS: Readonly<Record<FamiliarCardAuthor, string>> = {
  agent: 'The agent reported',
  host: 'Kleron noted',
  supervisor: 'I noted',
  owner: 'You said'
}

const familiar = useFamiliarStore()
const kanban = useKanbanStore()
const actions = useFamiliarActions()
const { goalLabel, accessName } = useFamiliarLabels()

const item = computed(() => props.card.item)

/** Today's brief, on its digest card. */
const digestBrief = computed(() =>
  props.card.kind === 'digest' && item.value?.kind === 'brief' ? item.value.brief : null
)
/** A chain card's landing (spec-familiar-chains §4.8). */
const feedChain = computed(() => props.card.chain)
const isLiveChain = computed(() => {
  const status = feedChain.value?.chain.status
  return status != null && status !== 'landed' && status !== 'stopped'
})
const latest = computed(() => props.card.updates[props.card.updates.length - 1])
/** Everything the card's updates carry (SK9), each thing once. */
const attachments = computed(() => cardAttachments(props.card))
const voice = computed(() => cardVoice(props.card, { goalLabel }))

/** Details open, from the message's link or the toolbar. */
const detailsOpen = ref(false)

/** A chain with more cards than this shows a bar instead of one pip per card. */
const MAX_PIPS = 16

interface Embed {
  title: string
  tag?: string
  status?: { label: string; color: BadgeColor; icon?: string }
  /** The author's words, in the embed rather than under the message. */
  summary?: string
}

/** What the message is about, as an embed. */
const embed = computed((): Embed | null => {
  const { card } = props
  const i = item.value
  const chain = feedChain.value
  if (chain) {
    return {
      title: chain.chain.phaseBranch,
      tag: chain.workstream,
      status: chainBadge(chain.chain)
    }
  }
  if (i?.kind === 'catch-up') {
    return {
      title: i.offer.label,
      status: { label: 'Missed', color: 'info', icon: 'i-lucide-calendar-clock' }
    }
  }
  if (card.kind === 'digest') {
    const day = i?.kind === 'brief' ? i.brief.day : card.id.replace(/^brief:/, '')
    return { title: `Brief for ${day}`, summary: digestBrief.value ? undefined : voice.value.note }
  }
  const run = card.run
  if (!run) return null
  const badge = familiarRunBadge(run)
  return {
    title: goalLabel(run),
    tag: run.goalRef
      ? kanban.allCards.find((c) => c.taskId === run.goalRef)?.workstream
      : undefined,
    status: { ...badge, label: badge.label.charAt(0).toUpperCase() + badge.label.slice(1) },
    summary: voice.value.note
  }
})

interface Chip {
  icon: string
  label: string
  mono?: boolean
}

/** The facts worth a glance: branches, commits, the model, what it spent. */
const chips = computed((): Chip[] => {
  const chain = feedChain.value
  if (chain) {
    const spent = formatCostCompact(chainSpend(chain.chain, familiar.runs))
    return [
      {
        icon: 'i-lucide-git-branch',
        label: `${chain.chain.phaseBranch} → ${chain.chain.base.branch}`,
        mono: true
      },
      {
        icon: 'i-lucide-coins',
        label: chain.capUsd ? `${spent} of $${chain.capUsd.toFixed(2)}` : spent
      }
    ]
  }
  const i = item.value
  if (i?.kind === 'catch-up') {
    return [{ icon: 'i-lucide-calendar', label: `Due ${describeSlot(i.offer.slotAt)}` }]
  }
  const run = props.card.run
  if (!run || props.card.kind === 'digest') return []
  const r = run.recovery
  const agent = r ? runAgentLabel(r) : null
  return [
    ...(r?.branch ? [{ icon: 'i-lucide-git-branch', label: r.branch, mono: true }] : []),
    ...(r?.commits?.length
      ? [{ icon: 'i-lucide-git-commit-horizontal', label: plural(r.commits.length, 'commit') }]
      : []),
    ...(r?.dirtyFiles?.length
      ? [{ icon: 'i-lucide-file-diff', label: `${r.dirtyFiles.length} uncommitted` }]
      : []),
    ...(agent ? [{ icon: 'i-lucide-bot', label: agent }] : []),
    ...(run.costUsd > 0 ? [{ icon: 'i-lucide-coins', label: formatCostCompact(run.costUsd) }] : [])
  ]
})

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/** A chain pip: merged, the card it's on, or still to come. */
function pipClass(index: number): string {
  const merged = feedChain.value?.merged ?? 0
  if (index < merged) return 'bg-success'
  if (index === merged && isLiveChain.value) {
    return 'bg-primary animate-pulse motion-reduce:animate-none'
  }
  return 'bg-accented'
}

/** The embed has reply buttons: what the item asks of you, the brief, the PR. */
const hasReplies = computed(() => {
  const i = item.value
  return (
    voice.value.ask ||
    props.card.kind === 'digest' ||
    (i?.kind === 'episode' && !!i.chain.landing?.pr)
  )
})

/** Failure output the update's body only previews. */
const fullOutput = computed(() => {
  const i = item.value
  if (i?.kind === 'chain') return i.step.failure?.output ?? null
  if (i?.kind === 'episode') return i.chain.landing?.failure?.output ?? null
  return null
})

/** What the card stands for that the update doesn't say. */
const facts = computed((): { text: string; mono?: boolean }[] => {
  const out: { text: string; mono?: boolean }[] = []
  const i = item.value
  const stage = props.card.run?.recovery?.stage
  if (stage) out.push({ text: `Stopped at ${stage}.` })
  if (i?.kind === 'chain' && i.dependents.length) {
    out.push({ text: skipBlockedReason.value })
  } else if (i?.kind === 'episode' && i.cards.length) {
    out.push({
      text: `${i.cards.map((c) => c.ref).join(', ')} ${i.cards.length === 1 ? 'is' : 'are'} merged and not Done yet.`
    })
  }
  const accessId = props.card.run?.accessId ?? props.card.accessId
  if (accessId) out.push({ text: `For ${accessName(accessId)}.` })
  return out
})

/** Earlier updates, decided approvals and settled step runs, newest first. */
const history = computed(() =>
  [
    ...props.card.updates.slice(0, -1).map((u, index) => ({
      key: `update:${index}`,
      at: u.at,
      text: u.headline,
      runId: null as string | null
    })),
    ...props.approvals.map((a) => ({
      key: a.id,
      at: a.updatedAt,
      text: approvalVoice(a, a.item?.kind === 'approval' ? a.item.approval : null).text,
      runId: null
    })),
    ...props.settledSteps.map((s) => ({
      key: s.id,
      at: s.updatedAt,
      text: cardVoice(s, { goalLabel }).text,
      runId: s.runId
    }))
  ].sort((a, b) => b.at - a.at)
)

const skipBlockedReason = computed(() => {
  const i = item.value
  if (i?.kind !== 'chain' || !i.dependents.length) return ''
  return `${i.dependents.join(', ')} ${i.dependents.length === 1 ? 'depends' : 'depend'} on this card, so the chain can't skip it.`
})

function openPr(url: string): void {
  window.api.openExternal(url).catch((error) => {
    notifyError({
      title: "Couldn't open the PR",
      error,
      description: `Open ${url} in your browser instead.`
    })
  })
}

/** Reading the digest unpins it. */
async function markRead(): Promise<void> {
  try {
    await familiar.markCardRead(props.card.id)
  } catch (error) {
    notifyError({
      title: "Couldn't mark the brief read",
      error,
      description: 'It stays pinned. Try again, or restart Familiar from Settings.'
    })
  }
}

function readBrief(): void {
  const i = item.value
  familiar.showBrief(i?.kind === 'brief' ? i.brief.day : props.card.id.replace(/^brief:/, ''))
  void markRead()
}
</script>
