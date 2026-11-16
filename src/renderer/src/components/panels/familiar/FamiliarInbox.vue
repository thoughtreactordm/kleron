<template>
  <div class="flex flex-col">
    <div class="relative min-h-0 flex-1">
      <div
        ref="scroller"
        class="h-full overflow-y-auto px-3 pb-3"
        @scroll="onScroll"
      >
        <PanelEmpty
          v-if="!thread.length"
          icon="i-lucide-cat"
          :title="`Nothing from ${familiar.name} yet`"
          :description="`When ${familiar.name} starts something, finishes it or needs you, it tells you here. Tell it what to do below.`"
        />
        <div
          v-else
          ref="listEl"
          class="flex flex-col"
        >
          <template
            v-for="entry in thread"
            :key="entry.key"
          >
            <!-- Where the messages you haven't seen start -->
            <USeparator
              v-if="entry.key === newMarkerKey"
              label="New"
              color="primary"
              class="mt-3"
              :ui="{ label: 'text-xs font-semibold text-primary' }"
            />
            <USeparator
              v-if="entry.type === 'day'"
              :label="entry.label"
              class="mt-4 mb-1"
              :ui="{ label: 'text-xs font-semibold text-dimmed' }"
            />
            <FamiliarApprovalCard
              v-else-if="entry.card.approvalId"
              :card="entry.card"
              :lead="entry.lead"
              :data-card-id="entry.card.id"
              :data-unread="showsUnread(entry.card) || undefined"
            />
            <FamiliarProposalCard
              v-else-if="isProposalCard(entry.card)"
              :card="entry.card"
              :lead="entry.lead"
              :data-card-id="entry.card.id"
              :data-unread="showsUnread(entry.card) || undefined"
            />
            <!-- Your ask and its thread, with the runs it started -->
            <FamiliarRequestCard
              v-else-if="isRequestCard(entry.card)"
              :card="entry.card"
              :runs="entry.settled"
              :lead="entry.lead"
              :data-card-id="entry.card.id"
              :data-unread="showsUnread(entry.card) || undefined"
            />
            <FamiliarFeedCard
              v-else
              :card="entry.card"
              :approvals="entry.approvals"
              :settled-steps="entry.settled"
              :lead="entry.lead"
              :data-card-id="entry.card.id"
              :data-unread="showsUnread(entry.card) || undefined"
            />
          </template>

          <!-- Familiar at work, the way a chat shows someone typing -->
          <p
            v-if="working"
            class="mt-4 flex items-center gap-2 text-xs text-muted"
            aria-live="polite"
          >
            <span :class="['flex shrink-0 justify-center', compact ? 'w-8' : 'w-18']">
              <FamiliarAvatar
                expression="working"
                :size="22"
              />
            </span>
            <span class="flex shrink-0 gap-0.5">
              <span
                v-for="delay in TYPING_DELAYS"
                :key="delay"
                :class="[
                  'size-1.5 rounded-full bg-(--ui-text-dimmed) animate-bounce motion-reduce:animate-none',
                  delay
                ]"
              />
            </span>
            <span class="min-w-0 truncate">
              <span class="font-semibold text-default">{{ familiar.name }}</span> is working on
              <span class="text-default">{{ working }}</span>
            </span>
          </p>
        </div>
      </div>

      <!-- Asks scrolled out of view: one tap to the oldest -->
      <UButton
        v-if="hiddenAsks"
        :label="hiddenAsks === 1 ? '1 thing needs you' : `${hiddenAsks} things need you`"
        :icon="asksBelow ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up'"
        color="neutral"
        variant="solid"
        size="xs"
        class="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full px-3 shadow-sm"
        @click="showFirstAsk"
      />
    </div>

    <div class="shrink-0 px-2 pb-2">
      <FamiliarTellBar @sent="scrollToBottom" />
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The Summary feed (spec-familiar-summary S4, S5, S7) as a conversation with
 * Familiar: main's cards, oldest first and the newest at the bottom, each
 * said in Familiar's voice; `familiarFeed` says which cards are messages of
 * their own and which fold into another. Each Tell
 * Familiar… ask is one request card, its thread inside it. Messages close
 * together share one face; a day starts a new section, a New line marks
 * where you stopped reading, and a typing line says what it's working on
 * now. A card is read once half of it has been on screen; the digest only
 * when you read it.
 */
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  isDigestCard,
  isSupervisorRun,
  type FamiliarFeedCard as FeedCard
} from '@shared/familiar/types'
import { swallowTransient } from '@shared/errorStrategy'
import { notifyError } from '@renderer/utils/notifyError'
import { useFamiliarStore } from '@renderer/stores/familiar'
import PanelEmpty from '../_shared/PanelEmpty.vue'
import FamiliarApprovalCard from './FamiliarApprovalCard.vue'
import FamiliarFeedCard from './FamiliarFeedCard.vue'
import FamiliarProposalCard from './FamiliarProposalCard.vue'
import FamiliarRequestCard from './FamiliarRequestCard.vue'
import FamiliarTellBar from './FamiliarTellBar.vue'
import { needsYou } from './familiarVoice'
import {
  feedEntries,
  feedRows,
  isProposalCard,
  isRequestCard,
  showsUnread,
  type FeedRow
} from './familiarFeed'
import { FAMILIAR_COMPACT } from './familiarFormat'
import FamiliarAvatar from './avatar/FamiliarAvatar.vue'
import { useFamiliarLabels } from './useFamiliarLabels'

type CardRow = Omit<FeedRow, 'at'> & { type: 'card'; key: string; lead: boolean }

type ThreadItem = { type: 'day'; key: string; label: string } | CardRow

const TYPING_DELAYS = [
  '[animation-delay:0ms]',
  '[animation-delay:200ms]',
  '[animation-delay:400ms]'
]

/** Messages further apart than this each get the avatar again. */
const GROUP_GAP_MS = 20 * 60_000
/** Within this of the bottom, new messages keep the thread scrolled down. */
const STICK_PX = 80
/** A card this tall on screen counts as seen even when it's under half visible. */
const SEEN_HEIGHT_PX = 200

const familiar = useFamiliarStore()
const compact = inject(FAMILIAR_COMPACT, false)
const { goalLabel } = useFamiliarLabels()
const scroller = ref<HTMLElement | null>(null)
const listEl = ref<HTMLElement | null>(null)

/** The thread's messages, oldest first. */
const feed = computed(() => feedRows(feedEntries(familiar.cards)))

const sameCards = (a: FeedCard[], b: FeedCard[]): boolean =>
  a.length === b.length && a.every((card, i) => card === b[i])

function dayLabel(at: number): string {
  const day = new Date(at)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (day.toDateString() === today.toDateString()) return 'Today'
  if (day.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return day.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
}

/**
 * Last thread's card rows. A row whose card, folds and lead are unchanged is
 * reused, so its message gets the same props and skips re-rendering: the store
 * keeps unchanged cards as the same objects (`keepUnchanged`).
 */
let lastRows = new Map<string, CardRow>()

const thread = computed<ThreadItem[]>(() => {
  const out: ThreadItem[] = []
  const rows = new Map<string, CardRow>()
  let lastDay = ''
  let lastSpeaker: 'familiar' | null = null
  let lastAt = 0
  for (const { at, card, approvals, settled } of feed.value) {
    const day = dayLabel(at)
    if (day !== lastDay) {
      out.push({ type: 'day', key: `day:${day}`, label: day })
      lastDay = day
      lastSpeaker = null
    }
    const lead = lastSpeaker !== 'familiar' || Math.abs(card.updatedAt - lastAt) > GROUP_GAP_MS
    const prev = lastRows.get(card.id)
    const row =
      prev &&
      prev.card === card &&
      prev.lead === lead &&
      sameCards(prev.approvals, approvals) &&
      sameCards(prev.settled, settled)
        ? prev
        : { type: 'card' as const, key: card.id, card, approvals, settled, lead }
    rows.set(card.id, row)
    out.push(row)
    lastSpeaker = 'familiar'
    lastAt = card.updatedAt
  }
  lastRows = rows
  return out
})

/** What Familiar is busy with right now, for the line under the thread. */
const working = computed(() => {
  const live = familiar.runs.filter((r) => r.state === 'running')
  if (!live.length) return ''
  const first = isSupervisorRun(live[0]) ? 'what you asked' : goalLabel(live[0])
  return live.length === 1 ? first : `${first} and ${live.length - 1} more`
})

// ── Scrolling: stay at the newest, and point back at asks out of view ──────

let stickToBottom = true
const hiddenAsks = ref(0)
/** The asks out of view are further down, not up. */
const asksBelow = ref(false)

function scrollToBottom(): void {
  stickToBottom = true
  void nextTick(pinToBottom)
}

function pinToBottom(): void {
  const el = scroller.value
  if (el) el.scrollTop = el.scrollHeight
}

/**
 * Messages change height after they mount: an off-screen one resolves its
 * `content-visibility` placeholder to its real height once it's shown, and
 * media load late. While the thread is stuck to the bottom, follow it. The
 * observer runs before the scroll event the shift causes, so `onScroll` still
 * finds the thread at the bottom.
 */
const resizes = new ResizeObserver(() => {
  if (stickToBottom) pinToBottom()
})
watch(listEl, (el, old) => {
  if (old) resizes.unobserve(old)
  if (el) resizes.observe(el)
})

/** Asks in the thread, when none of them is on screen. */
function updateHiddenAsks(): void {
  const el = scroller.value
  const asks = listEl.value?.querySelectorAll<HTMLElement>('[data-ask]') ?? []
  if (!el || !asks.length) {
    hiddenAsks.value = 0
    return
  }
  const view = el.getBoundingClientRect()
  const anyVisible = [...asks].some((ask) => {
    const box = ask.getBoundingClientRect()
    return box.bottom > view.top && box.top < view.bottom
  })
  hiddenAsks.value = anyVisible ? 0 : asks.length
  asksBelow.value = asks[0].getBoundingClientRect().top >= view.bottom
}

function onScroll(): void {
  const el = scroller.value
  if (!el) return
  stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_PX
  updateHiddenAsks()
}

function showFirstAsk(): void {
  listEl.value
    ?.querySelector<HTMLElement>('[data-ask]')
    ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

/** Cards that wait on you, so a new one updates the pointer even when the thread doesn't move. */
const askCount = computed(
  () => thread.value.filter((t) => t.type === 'card' && needsYou(t.card)).length
)

/** The first message you hadn't seen when you opened the thread; it keeps its line while you read. */
const newMarkerKey = ref<string | null>(null)

watch(
  [thread, askCount, working],
  () => {
    newMarkerKey.value ??=
      thread.value.find((t) => t.type === 'card' && t.card.readAt == null && !isDigestCard(t.card))
        ?.key ?? null
    if (stickToBottom) scrollToBottom()
    observeUnread()
    void nextTick(updateHiddenAsks)
  },
  { flush: 'post' }
)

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
      .then(() => {
        // Marked or not, a later sighting may send it again: a request's news makes it unread.
        requested.delete(id)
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

/** A chip asked for one card (`kleron://request/<id>`): scroll to it once it's in the list. */
watch(
  [() => familiar.revealCardId, listEl],
  async ([id, el]) => {
    if (!id || !el) return
    await nextTick()
    familiar.revealCardId = null
    const card = el.querySelector<HTMLElement>(`[data-card-id="${CSS.escape(id)}"]`)
    if (card) {
      stickToBottom = false
      card.scrollIntoView({ block: 'center', behavior: 'smooth' })
      return
    }
    notifyError({
      title: "Couldn't find that request",
      description: "It isn't in the feed any more. Look for it in the Runs tab."
    })
  },
  { immediate: true }
)

onMounted(() => {
  observer = new IntersectionObserver(onSeen, { threshold: [0.1, 0.5, 1] })
  document.addEventListener('visibilitychange', observeUnread)
  observeUnread()
  scrollToBottom()
  void nextTick(updateHiddenAsks)
})

onBeforeUnmount(() => {
  resizes.disconnect()
  document.removeEventListener('visibilitychange', observeUnread)
  observer?.disconnect()
  observer = null
})
</script>
