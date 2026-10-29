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
      />
    </template>
  </div>
</template>

<script setup lang="ts">
/**
 * The Summary feed (spec-familiar-summary S4, S5, S7): main's cards, with each
 * approval nested under its run's card. The unread digest leads, then what
 * waits on you (pending proposals included), then what's running, then the rest, newest first. A card is
 * read once half of it has been on screen; the digest only when you read it.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { FamiliarFeedCard as FeedCard, RunState } from '@shared/familiar/types'
import { swallowTransient } from '@shared/errorStrategy'
import { useFamiliarStore } from '@renderer/stores/familiar'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import FamiliarApprovalCard from './FamiliarApprovalCard.vue'
import FamiliarFeedCard from './FamiliarFeedCard.vue'
import FamiliarProposalCard from './FamiliarProposalCard.vue'

interface FeedEntry {
  card: FeedCard
  approvals: FeedCard[]
}

const LIVE_STATES: ReadonlySet<RunState> = new Set(['queued', 'running', 'waiting-approval'])
/** A card this tall on screen counts as seen even when it's under half visible. */
const SEEN_HEIGHT_PX = 200

const familiar = useFamiliarStore()
const listEl = ref<HTMLElement | null>(null)

const newestFirst = (a: FeedCard, b: FeedCard): number => b.updatedAt - a.updatedAt

const feed = computed<FeedEntry[]>(() => {
  const runCards = new Set(familiar.cards.flatMap((c) => (c.kind === 'run' ? [c.runId] : [])))
  const nested = new Map<string, FeedCard[]>()
  const top: FeedCard[] = []
  for (const card of familiar.cards) {
    if (card.kind === 'action' && card.approvalId && card.runId && runCards.has(card.runId)) {
      nested.set(card.runId, [...(nested.get(card.runId) ?? []), card])
    } else top.push(card)
  }
  const entries = top.map(
    (card): FeedEntry => ({
      card,
      // Pending first, then newest.
      approvals: (card.kind === 'run' && card.runId ? (nested.get(card.runId) ?? []) : []).sort(
        (a, b) => Number(b.item != null) - Number(a.item != null) || newestFirst(a, b)
      )
    })
  )
  const rank = ({ card, approvals }: FeedEntry): number => {
    if (card.pinned) return 0
    if ((card.item && card.kind !== 'digest') || approvals.some((a) => a.item)) return 1
    if (card.proposal?.status === 'pending') return 1
    if (card.run && LIVE_STATES.has(card.run.state)) return 2
    return 3
  }
  return entries.sort((a, b) => rank(a) - rank(b) || newestFirst(a.card, b.card))
})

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
