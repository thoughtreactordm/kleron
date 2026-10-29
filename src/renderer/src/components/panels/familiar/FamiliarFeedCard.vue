<template>
  <UCard
    variant="outline"
    :ui="CARD_UI"
  >
    <div class="flex items-start gap-2">
      <UIcon
        :name="head.icon"
        :class="['size-4 shrink-0 mt-0.5', head.iconClass]"
      />
      <div class="min-w-0 flex-1 space-y-1.5">
        <p class="type-item-title text-highlighted break-words">{{ latest.headline }}</p>
        <div class="flex flex-wrap items-center gap-1.5">
          <UBadge
            v-for="badge in head.badges"
            :key="badge.label"
            :label="badge.label"
            :color="badge.color"
            :variant="badge.variant ?? 'subtle'"
            size="sm"
          />
          <span
            v-for="meta in head.meta"
            :key="meta"
            class="type-supporting text-muted truncate"
          >
            {{ meta }}
          </span>
          <UTooltip
            v-if="latest.summarized"
            :text="`The agent didn't report, so ${latest.summarized.model} summarized its recent activity.`"
          >
            <UBadge
              label="summarized"
              icon="i-lucide-sparkles"
              color="neutral"
              variant="outline"
              size="sm"
            />
          </UTooltip>
          <span class="type-supporting text-dimmed">{{ timeAgo(latest.at) }}</span>
        </div>

        <!-- A chain's progress through its cards, and the one it's on -->
        <div
          v-if="feedChain"
          class="space-y-1"
        >
          <UProgress
            :model-value="feedChain.merged"
            :max="Math.max(feedChain.total, 1)"
            :color="chainBadge(feedChain.chain).color"
            size="xs"
          />
          <p class="type-supporting text-muted truncate">
            {{ feedChain.merged }} of {{ feedChain.total }} merged
            <template v-if="feedChain.current">
              · now
              <span
                v-if="feedChain.current.ref"
                class="font-mono"
                >{{ feedChain.current.ref }}</span
              >
              {{ feedChain.current.title }}
            </template>
          </p>
          <p
            v-if="chainWait"
            class="type-supporting text-muted break-words"
          >
            <span class="text-dimmed">Waiting:</span> {{ chainWait }}
          </p>
        </div>

        <!-- eslint-disable-next-line vue/no-v-html -- markdown-it with html off -->
        <div
          v-if="latest.body"
          class="chat-markdown text-sm text-default break-words"
          v-html="renderMarkdownPlain(latest.body)"
        />
        <p
          v-if="latest.next"
          class="type-supporting text-muted"
        >
          <span class="text-dimmed">Next:</span> {{ latest.next }}
        </p>

        <!-- What a supervisor turn did, each linked to the run it touched -->
        <ul
          v-if="latest.actions?.length"
          class="space-y-1"
        >
          <li
            v-for="(action, index) in latest.actions"
            :key="index"
            class="flex items-start gap-1.5 type-supporting text-default"
          >
            <UIcon
              name="i-lucide-check"
              class="size-3.5 shrink-0 mt-0.5 text-success"
            />
            <span class="min-w-0 flex-1 break-words">{{ action.summary }}</span>
            <UButton
              v-if="action.runId"
              label="Run"
              trailing-icon="i-lucide-arrow-up-right"
              color="neutral"
              variant="link"
              size="xs"
              class="shrink-0 p-0"
              @click="familiar.showRun(action.runId)"
            />
          </li>
        </ul>

        <!-- What the inbox item adds that the update doesn't say -->
        <p
          v-if="item?.kind === 'run' && recoveryLine(item.run)"
          class="type-supporting text-muted font-mono truncate"
        >
          {{ recoveryLine(item.run) }}
        </p>
        <p
          v-else-if="item?.kind === 'chain' && item.dependents.length"
          class="type-supporting text-muted"
        >
          {{ item.dependents.join(', ') }}
          {{ item.dependents.length === 1 ? 'depends' : 'depend' }} on this card, so the chain can't
          skip it.
        </p>
        <p
          v-else-if="item?.kind === 'episode' && item.cards.length"
          class="type-supporting text-muted"
        >
          {{ item.cards.map((c) => c.ref).join(', ') }}
          {{ item.cards.length === 1 ? 'is' : 'are' }} merged and not Done yet.
        </p>
        <p
          v-else-if="item?.kind === 'catch-up'"
          class="type-supporting text-muted"
        >
          Due {{ describeSlot(item.offer.slotAt) }} while Kleron was asleep or closed.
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
              class="max-h-64 overflow-auto rounded-md bg-elevated p-2 font-mono text-xs text-default whitespace-pre-wrap break-all"
              >{{ fullOutput }}</pre
            >
          </template>
        </UCollapsible>

        <UCollapsible
          v-if="earlier.length"
          class="space-y-1.5"
        >
          <UButton
            :label="earlier.length === 1 ? '1 earlier update' : `${earlier.length} earlier updates`"
            color="neutral"
            variant="link"
            size="xs"
            trailing-icon="i-lucide-chevron-down"
            class="group px-0"
            :ui="COLLAPSE_BUTTON_UI"
          />
          <template #content>
            <ul class="space-y-2 border-t border-default pt-2">
              <li
                v-for="update in earlier"
                :key="`${update.at}:${update.author}`"
                class="space-y-0.5"
              >
                <p class="type-supporting text-muted">
                  <span class="text-highlighted">{{ update.headline }}</span>
                  · {{ AUTHOR_LABEL[update.author] }}{{ update.summarized ? ', summarized' : '' }} ·
                  {{ timeAgo(update.at) }}
                </p>
                <!-- eslint-disable-next-line vue/no-v-html -- markdown-it with html off -->
                <div
                  v-if="update.body"
                  class="chat-markdown type-supporting text-muted break-words"
                  v-html="renderMarkdownPlain(update.body)"
                />
              </li>
            </ul>
          </template>
        </UCollapsible>
      </div>
    </div>

    <!-- Approvals this run asked for, newest pending first -->
    <div
      v-if="approvals.length"
      class="mt-3 space-y-2"
    >
      <FamiliarApprovalCard
        v-for="approval in approvals"
        :key="approval.id"
        :card="approval"
        :data-card-id="approval.id"
        :data-unread="approval.readAt == null || undefined"
        nested
      />
    </div>

    <!-- A chain card's step runs (FamiliarInbox) -->
    <slot />

    <template
      v-if="hasFooter"
      #footer
    >
      <div class="flex flex-wrap items-center justify-end gap-2">
        <UButton
          v-if="card.runId"
          label="Timeline"
          icon="i-lucide-activity"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="familiar.showRun(card.runId)"
        />
        <UButton
          v-if="card.run && isSteerable(card.run)"
          label="Steer…"
          icon="i-lucide-message-square-share"
          color="neutral"
          variant="ghost"
          size="xs"
          @click="familiar.tellFamiliar({ runId: card.run.id })"
        />
        <template v-if="feedChain">
          <UButton
            v-if="isLiveChain"
            label="Steer…"
            icon="i-lucide-message-square-share"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="familiar.tellFamiliar({ chainId: feedChain.chain.id })"
          />
          <UButton
            label="Show chain"
            icon="i-lucide-link"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="openFamiliarChains()"
          />
          <template
            v-if="feedChain.chain.status === 'running' || feedChain.chain.status === 'waiting'"
          >
            <UButton
              v-if="feedChain.chain.pausedAt"
              label="Resume"
              icon="i-lucide-play"
              color="neutral"
              variant="outline"
              size="xs"
              :loading="actions.isBusy(chainKey(feedChain.chain))"
              @click="actions.resumeChain(feedChain.chain)"
            />
            <UButton
              v-else
              label="Pause"
              icon="i-lucide-pause"
              color="neutral"
              variant="outline"
              size="xs"
              :loading="actions.isBusy(chainKey(feedChain.chain))"
              @click="actions.pauseChain(feedChain.chain)"
            />
          </template>
          <!-- A parked chain's item offers its own Stop chain -->
          <UButton
            v-if="isLiveChain && !item?.actions.includes('stop-chain')"
            label="Stop"
            icon="i-lucide-square"
            color="error"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(chainKey(feedChain.chain))"
            @click="actions.stopChain({ id: chainKey(feedChain.chain), chain: feedChain.chain })"
          />
        </template>
        <template v-if="item?.kind === 'run'">
          <UButton
            v-if="item.actions.includes('discard')"
            label="Discard"
            icon="i-lucide-trash-2"
            color="error"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(`run:${item.run.id}`)"
            @click="actions.discardRun(item.run)"
          />
          <UButton
            v-if="item.actions.includes('continue')"
            label="Continue in chat"
            icon="i-lucide-messages-square"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(`run:${item.run.id}`)"
            @click="actions.continueInChat(item.run)"
          />
          <UButton
            v-if="item.actions.includes('resume')"
            label="Resume"
            icon="i-lucide-play"
            size="xs"
            :loading="actions.isBusy(`run:${item.run.id}`)"
            @click="actions.resumeRun(item.run)"
          />
        </template>
        <template v-else-if="item?.kind === 'chain'">
          <UButton
            v-if="item.actions.includes('stop-chain')"
            label="Stop chain"
            icon="i-lucide-square"
            color="error"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(item.id)"
            @click="actions.stopChain(item)"
          />
          <UButton
            v-if="item.actions.includes('skip-card')"
            label="Skip card"
            icon="i-lucide-skip-forward"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(item.id) || item.dependents.length > 0"
            @click="actions.skipChainStep(item)"
          />
          <UButton
            v-if="item.actions.includes('continue')"
            label="Continue in chat"
            icon="i-lucide-messages-square"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(item.id) || actions.isBusy(`run:${item.run.id}`)"
            @click="actions.continueInChat(item.run)"
          />
          <UButton
            v-if="item.actions.includes('retry')"
            label="Retry"
            icon="i-lucide-rotate-ccw"
            size="xs"
            :loading="actions.isBusy(item.id)"
            @click="actions.retryChainStep(item)"
          />
        </template>
        <template v-else-if="item?.kind === 'episode'">
          <UButton
            v-if="item.chain.landing?.pr"
            :label="`Open PR #${item.chain.landing.pr.number}`"
            icon="i-lucide-git-pull-request"
            color="neutral"
            variant="outline"
            size="xs"
            @click="openPr(item.chain.landing.pr.url)"
          />
          <UButton
            v-if="item.actions.includes('stop-chain')"
            label="Stop chain"
            icon="i-lucide-square"
            color="error"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(item.id)"
            @click="actions.stopChain(item)"
          />
          <UButton
            v-if="item.actions.includes('retry')"
            label="Retry"
            icon="i-lucide-rotate-ccw"
            size="xs"
            :loading="actions.isBusy(item.id)"
            @click="actions.retryLanding(item)"
          />
          <UButton
            v-if="item.actions.includes('mark-done')"
            label="Mark episode cards Done"
            icon="i-lucide-check-check"
            size="xs"
            :loading="actions.isBusy(item.id)"
            @click="actions.markEpisodeDone(item)"
          />
        </template>
        <template v-else-if="item?.kind === 'catch-up'">
          <UButton
            v-if="item.actions.includes('skip')"
            label="Skip"
            icon="i-lucide-skip-forward"
            color="neutral"
            variant="outline"
            size="xs"
            :disabled="actions.isBusy(`catch-up:${item.offer.sourceId}`)"
            @click="actions.skipCatchUp(item.offer)"
          />
          <UButton
            v-if="item.actions.includes('run-now')"
            label="Run now"
            icon="i-lucide-play"
            size="xs"
            :loading="actions.isBusy(`catch-up:${item.offer.sourceId}`)"
            @click="actions.runCatchUp(item.offer)"
          />
        </template>
        <template v-else-if="card.kind === 'digest'">
          <UButton
            v-if="card.pinned"
            label="Mark read"
            icon="i-lucide-check"
            color="neutral"
            variant="ghost"
            size="xs"
            @click="markRead"
          />
          <UButton
            label="Read"
            icon="i-lucide-square-arrow-out-up-right"
            color="neutral"
            variant="outline"
            size="xs"
            @click="readBrief"
          />
        </template>
      </div>
    </template>
  </UCard>
</template>

<script setup lang="ts">
/**
 * One card in the Summary feed (spec-familiar-summary S4, S5, S7): a run's
 * living card with its approvals nested under it, a chain episode's card
 * (spec-familiar-chains §4.8) with its progress, controls and step runs in
 * the default slot, a missed schedule, or the brief's digest. The latest
 * update leads; earlier ones fold away. Every action the inbox item offers is
 * a button here.
 */
import { computed } from 'vue'
import type { FamiliarFeedCard, Run } from '@shared/familiar/types'
import { runAgentLabel } from '@shared/familiar/types'
import { describeSlot } from '@shared/familiar/wallClock'
import { useFamiliarStore } from '@renderer/stores/familiar'
import { chainKey, useFamiliarActions } from '@renderer/composables/useFamiliarActions'
import { openFamiliarChains } from '@renderer/composables/useFamiliarCommands'
import { BADGE_COLOR_CLASS, familiarRunBadge } from '@renderer/composables/useCardWorktree'
import { formatCostCompact } from '@renderer/components/agents/runFormat'
import { timeAgo } from '@renderer/utils/timeAgo'
import { notifyError } from '@renderer/utils/notifyError'
import { renderMarkdownPlain } from '@renderer/utils/markdown'
import FamiliarApprovalCard from './FamiliarApprovalCard.vue'
import {
  AUTHOR_LABEL,
  CHAIN_FAILURE_LABEL,
  chainBadge,
  chainSpend,
  isSteerable,
  LANDING_FAILURE_LABEL,
  type BadgeColor
} from './familiarFormat'
import { useFamiliarLabels } from './useFamiliarLabels'

const props = withDefaults(
  defineProps<{
    card: FamiliarFeedCard
    /** Action cards for this run's approvals. */
    approvals?: FamiliarFeedCard[]
  }>(),
  { approvals: () => [] }
)

const CARD_UI = { header: 'px-3 py-2 sm:px-3', body: 'p-3 sm:p-3', footer: 'px-3 py-2 sm:px-3' }
const COLLAPSE_BUTTON_UI = {
  trailingIcon: 'group-data-[state=open]:rotate-180 transition-transform duration-200'
}

interface HeadBadge {
  label: string
  color: BadgeColor
  variant?: 'subtle' | 'outline'
}

const familiar = useFamiliarStore()
const actions = useFamiliarActions()
const { mandateName } = useFamiliarLabels()

const item = computed(() => props.card.item)
/** A chain card's episode (spec-familiar-chains §4.8). */
const feedChain = computed(() => props.card.chain)
const isLiveChain = computed(() => {
  const status = feedChain.value?.chain.status
  return status != null && status !== 'landed' && status !== 'stopped'
})
/** Why a chain that isn't parked is waiting: the latest update says a park's reason. */
const chainWait = computed(() => {
  const chain = feedChain.value?.chain
  return chain?.status === 'waiting' && !chain.pausedAt ? (chain.waitReason ?? null) : null
})
const latest = computed(() => props.card.updates[props.card.updates.length - 1])
/** Newest first, the latest left out: it leads the card. */
const earlier = computed(() => props.card.updates.slice(0, -1).reverse())

/** Failure output the update's body only previews. */
const fullOutput = computed(() => {
  const i = item.value
  if (i?.kind === 'chain') return i.step.failure?.output ?? null
  if (i?.kind === 'episode') return i.chain.landing?.failure?.output ?? null
  return null
})

/** The icon, badges and meta line for what the card stands for. */
const head = computed(
  (): {
    icon: string
    iconClass: string
    badges: HeadBadge[]
    meta: string[]
  } => {
    const { card } = props
    const i = item.value
    const chain = feedChain.value
    if (chain) {
      const badge = chainBadge(chain.chain)
      const failure =
        i?.kind === 'chain' && i.step.failure
          ? CHAIN_FAILURE_LABEL[i.step.failure.kind]
          : chain.chain.landing?.failure
            ? LANDING_FAILURE_LABEL[chain.chain.landing.failure.kind]
            : null
      const spent = chainSpend(chain.chain, familiar.runs)
      return {
        icon: badge.icon,
        iconClass: BADGE_COLOR_CLASS[badge.color],
        badges: [
          { label: badge.label, color: badge.color },
          { label: chain.workstream, color: 'neutral', variant: 'outline' },
          ...(failure
            ? [{ label: failure, color: 'neutral' as const, variant: 'outline' as const }]
            : [])
        ],
        meta: [
          `Episode ${chain.episode} · ${chain.chain.phaseBranch} → ${chain.chain.base.branch}`,
          chain.capUsd
            ? `${formatCostCompact(spent)} of $${chain.capUsd.toFixed(2)}`
            : formatCostCompact(spent),
          ...(card.mandateId ? [mandateName(card.mandateId)] : [])
        ]
      }
    }
    if (i?.kind === 'catch-up') {
      return {
        icon: 'i-lucide-calendar-clock',
        iconClass: 'text-info',
        badges: [{ label: 'Missed', color: 'info' }],
        meta: []
      }
    }
    if (card.kind === 'digest') {
      return {
        icon: 'i-lucide-newspaper',
        iconClass: 'text-primary',
        badges: card.pinned ? [{ label: 'Unread', color: 'primary' }] : [],
        meta: []
      }
    }
    const run = card.run
    if (!run) {
      return { icon: 'i-lucide-activity', iconClass: 'text-muted', badges: [], meta: [] }
    }
    const badge = familiarRunBadge(run)
    const badges: HeadBadge[] = [{ label: badge.label, color: badge.color }]
    if (card.kind === 'steer') {
      badges.push({ label: 'Tell Familiar', color: 'primary', variant: 'outline' })
    }
    return {
      icon: badge.icon,
      iconClass: BADGE_COLOR_CLASS[badge.color],
      badges,
      meta: runMeta(run)
    }
  }
)

/** Agent, cost and mandate: who's doing it and what it has spent. */
function runMeta(run: Run): string[] {
  const agent = run.recovery ? runAgentLabel(run.recovery) : null
  return [...(agent ? [agent] : []), formatCostCompact(run.costUsd), mandateName(run.mandateId)]
}

const hasFooter = computed(
  () =>
    props.card.runId != null ||
    props.card.kind === 'digest' ||
    item.value != null ||
    feedChain.value != null
)

/** Branch and worktree state the recovery record holds. */
function recoveryLine(run: Run): string {
  const r = run.recovery
  if (!r) return ''
  return [
    r.branch,
    r.commits?.length ? `${r.commits.length} commits` : '',
    r.dirtyFiles?.length ? `${r.dirtyFiles.length} uncommitted files` : '',
    r.stage ? `at ${r.stage}` : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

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
