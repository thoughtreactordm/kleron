<template>
  <PanelEmpty
    v-if="!feed.length"
    icon="i-lucide-inbox"
    title="Nothing waiting for you"
    description="Runs, approvals, parked chains, landed episodes, missed schedules and the daily brief show up here."
  />
  <div
    v-else
    ref="listEl"
    class="p-3 space-y-3"
  >
    <template
      v-for="entry in feed"
      :key="entry.card.id"
    >
      <!-- An approval whose run has no card of its own -->
      <FamiliarApprovalCard
        v-if="entry.card.approvalId"
        :card="entry.card"
        :data-card-id="entry.card.id"
        :data-unread="entry.card.readAt == null || undefined"
      />
      <FamiliarProposalCard
        v-else-if="entry.card.kind === 'proposal' && entry.card.proposal"
        :card="{ ...entry.card, proposal: entry.card.proposal }"
        :data-card-id="entry.card.id"
        :data-unread="entry.card.readAt == null || undefined"
      />
      <FamiliarFeedCard
        v-else
        :card="entry.card"
        :approvals="entry.approvals"
        :data-card-id="entry.card.id"
        :data-unread="(entry.card.readAt == null && entry.card.kind !== 'digest') || undefined"
      >
        <!-- A chain's step and land runs: the ones that need you or are going, then the rest folded -->
        <template v-if="entry.steps.length">
          <FamiliarFeedCard
            v-for="step in openSteps(entry)"
            :key="step.card.id"
            :card="step.card"
            :approvals="step.approvals"
            :data-card-id="step.card.id"
            :data-unread="step.card.readAt == null || undefined"
          />
          <UCollapsible
            v-if="restSteps(entry).length"
            class="space-y-2"
          >
            <UButton
              :label="
                restSteps(entry).length === 1
                  ? '1 earlier step run'
                  : `${restSteps(entry).length} earlier step runs`
              "
              color="neutral"
              variant="link"
              size="xs"
              trailing-icon="i-lucide-chevron-down"
              class="group px-0"
              :ui="COLLAPSE_BUTTON_UI"
            />
            <template #content>
              <div class="space-y-2">
                <FamiliarFeedCard
                  v-for="step in restSteps(entry)"
                  :key="step.card.id"
                  :card="step.card"
                  :approvals="step.approvals"
                  :data-card-id="step.card.id"
                  :data-unread="step.card.readAt == null || undefined"
                />
              </div>
            </template>
          </UCollapsible>
        </template>
      </FamiliarFeedCard>
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * The Summary feed (spec-familiar-summary S4, S5, S7): main's cards, with each
 * approval nested under its run's card, and each chain step's and land run's
 * card under its chain's (spec-familiar-chains §4.8). The unread digest
 * leads, then what waits on you (pending proposals included), then what's
 * running, then the rest, newest first. A card is read once half of it has
 * been on screen; the digest only when you read it.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  chainRunIds,
  type ChainStatus,
  type FamiliarFeedCard as FeedCard,
  type RunState
} from '@shared/familiar/types'
import { swallowTransient } from '@shared/errorStrategy'
import { useFamiliarStore } from '@renderer/stores/familiar'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import FamiliarApprovalCard from './FamiliarApprovalCard.vue'
import FamiliarFeedCard from './FamiliarFeedCard.vue'
import FamiliarProposalCard from './FamiliarProposalCard.vue'

interface FeedEntry {
  card: FeedCard
  approvals: FeedCard[]
  /** A chain card's run cards, newest first. */
  steps: FeedEntry[]
}

const COLLAPSE_BUTTON_UI = {
  trailingIcon: 'group-data-[state=open]:rotate-180 transition-transform duration-200'
}

const LIVE_STATES: ReadonlySet<RunState> = new Set(['queued', 'running', 'waiting-approval'])
const LIVE_CHAIN_STATUSES: ReadonlySet<ChainStatus> = new Set([
  'running',
  'waiting',
  'parked',
  'landing'
])
/** A card this tall on screen counts as seen even when it's under half visible. */
const SEEN_HEIGHT_PX = 200

const familiar = useFamiliarStore()
const listEl = ref<HTMLElement | null>(null)

const newestFirst = (a: FeedCard, b: FeedCard): number => b.updatedAt - a.updatedAt

const feed = computed<FeedEntry[]>(() => {
  const runCards = new Set(familiar.cards.flatMap((c) => (c.kind === 'run' ? [c.runId] : [])))
  // A run card under the chain card whose episode took it.
  const chainOf = new Map<string, string>()
  for (const card of familiar.cards) {
    if (card.kind !== 'chain' || !card.chain) continue
    for (const runId of chainRunIds(card.chain.chain)) {
      if (runCards.has(runId)) chainOf.set(runId, card.id)
    }
  }
  const nested = new Map<string, FeedCard[]>()
  const steps = new Map<string, FeedCard[]>()
  const top: FeedCard[] = []
  for (const card of familiar.cards) {
    const chainId = card.kind === 'run' && card.runId ? chainOf.get(card.runId) : undefined
    if (card.kind === 'action' && card.approvalId && card.runId && runCards.has(card.runId)) {
      nested.set(card.runId, [...(nested.get(card.runId) ?? []), card])
    } else if (chainId) {
      steps.set(chainId, [...(steps.get(chainId) ?? []), card])
    } else top.push(card)
  }
  const entry = (card: FeedCard): FeedEntry => ({
    card,
    // Pending first, then newest.
    approvals: (card.kind === 'run' && card.runId ? (nested.get(card.runId) ?? []) : []).sort(
      (a, b) => Number(b.item != null) - Number(a.item != null) || newestFirst(a, b)
    ),
    steps: (steps.get(card.id) ?? []).sort(newestFirst).map(entry)
  })
  const rank = ({ card, approvals, steps }: FeedEntry): number => {
    if (card.pinned) return 0
    if ((card.item && card.kind !== 'digest') || approvals.some((a) => a.item)) return 1
    if (card.proposal?.status === 'pending') return 1
    if (steps.some((s) => rank(s) === 1)) return 1
    if (card.run && LIVE_STATES.has(card.run.state)) return 2
    if (card.chain && LIVE_CHAIN_STATUSES.has(card.chain.chain.status)) return 2
    return 3
  }
  return top.map(entry).sort((a, b) => rank(a) - rank(b) || newestFirst(a.card, b.card))
})

/** A step run is open while it needs you or is going; the rest fold away. */
function isOpenStep({ card, approvals }: FeedEntry): boolean {
  return (
    card.item != null ||
    approvals.some((a) => a.item) ||
    (card.run != null && LIVE_STATES.has(card.run.state))
  )
}

const openSteps = (entry: FeedEntry): FeedEntry[] => entry.steps.filter(isOpenStep)
const restSteps = (entry: FeedEntry): FeedEntry[] => entry.steps.filter((s) => !isOpenStep(s))

// ── Read when seen ─────────────────────────────────────────────────────────

/** Ids already sent to main, so a reload in flight doesn't send them twice. */
const requested = new Set<string>()
let observer: IntersectionObserver | null = null

function onSeen(entries: IntersectionObserverEntry[]): void {
  if (document.visibilityState !== 'visible') return
  for (const entry of entries) {
    const el = entry.target as HTMLElement
    const id = el.dataset.cardId
    if (!id || el.dataset.unread == null || requested.has(id) || !entry.isIntersecting) continue
    if (entry.intersectionRatio < 0.5 && entry.intersectionRect.height < SEEN_HEIGHT_PX) continue
    requested.add(id)
    familiar
      .markCardRead(id)
      .catch(swallowTransient(null, 'familiar: mark card read'))
      .then((card) => {
        // Not marked: let the next sighting try again.
        if (!card) requested.delete(id)
      })
  }
}

/** Watch every unread card on screen now; re-observing fires each once more. */
function observeUnread(): void {
  if (!observer) return
  observer.disconnect()
  listEl.value
    ?.querySelectorAll<HTMLElement>('[data-card-id][data-unread]')
    .forEach((el) => observer!.observe(el))
}

onMounted(() => {
  observer = new IntersectionObserver(onSeen, { threshold: [0.1, 0.5, 1] })
  document.addEventListener('visibilitychange', observeUnread)
  observeUnread()
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', observeUnread)
  observer?.disconnect()
  observer = null
})

watch(feed, observeUnread, { flush: 'post' })
</script>
