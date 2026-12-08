// ---------------------------------------------------------------------------
// Kanban renderer store (C3)
// ---------------------------------------------------------------------------
// The single source of truth for the board on the renderer side. Holds the
// `KanbanBoardSnapshot` fetched over IPC, subscribes to the `kanban:changed`
// watcher broadcast (debounced refetch + reconcile), and exposes optimistic
// mutations so the board feels instant while the on-disk store catches up.
//
// The C4 panel/components and the D3 kickoff/popover logic both consume this
// store rather than touching `window.api.kanban*` directly, so board state stays
// consistent across the panel, the card popovers, and the worktree badges.
// ---------------------------------------------------------------------------

import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { useAppStore } from './app'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { isShown, spaceSlots } from '../composables/spaceScope'
import { fuzzyScoreLoose } from '../utils/fuzzyScore'
import type {
  KanbanBoardSnapshot,
  KanbanCard,
  KanbanColumn,
  KanbanCardCreate,
  KanbanCardUpdate,
  KanbanInitOptions,
  KanbanBoardFilter,
  KanbanCardReadiness,
  KanbanCardRecency,
  KanbanColumnSort,
  KanbanScope,
  KanbanTriageKind,
  Workstream,
  WorkstreamConfig,
  WorkstreamSnapshot
} from '@shared/kanban'
import {
  TRIAGE_STATUS,
  DEFAULT_WORKSTREAM_CONFIG,
  DEFAULT_KANBAN_COLUMN_SORT,
  DONE_STATUS,
  EMPTY_KANBAN_BOARD_FILTER,
  KANBAN_FILTER_UNSET,
  KANBAN_PRIORITY_RANK,
  openDependencies
} from '@shared/kanban'
import { cardWorktreeSnapshot } from '../composables/useCardWorktree'
import { notifyError } from '../utils/notifyError'
import type { TicketSnapshotView, TrackerRefreshResult } from '@shared/trackers'
import { DEFAULT_TRACKER_REFRESH_TTL_MS } from '@shared/trackers'
import { swallowTransient } from '@shared/errorStrategy'

/** `checks.json` errors already reported, so each shows once (see reportChecksState). */
const reportedChecksErrors = new Set<string>()

/** Debounce window for coalescing watcher events into a single refetch. */
const REFRESH_DEBOUNCE_MS = 150

/** Triage kinds in display order — also the grouping keys for {@link triageByKind}. */
const TRIAGE_KINDS: KanbanTriageKind[] = ['bug', 'suggestion', 'human-verify']

/** Bucket key in {@link cardsByWorkstream} for cards with no workstream. */
export const UNASSIGNED_WORKSTREAM = '__unassigned__'

/** Built-in Scope Deck keys that are not workstream tags. */
const BUILT_IN_SCOPE_KEYS = new Set<string>(['all', 'live', 'triage', 'workstreams'])

/** Max recently opened workstreams remembered per project for the Scope Deck. */
const MAX_RECENT_WORKSTREAMS = 5

/** Visible cards inside a single board column clustered under one workstream. */
export interface KanbanWorkstreamGroup {
  /** Workstream tag, or {@link UNASSIGNED_WORKSTREAM} for cards without a workstream. */
  key: string
  /** Resolved workstream metadata, or null for the unassigned bucket. */
  workstream: Workstream | null
  cards: KanbanCard[]
}

const DAY_MS = 24 * 60 * 60 * 1000
const STALE_DAYS = 30

/**
 * A card is ready when it isn't done and nothing it depends on is still open.
 * A dependency that no longer exists (deleted, archived) counts as satisfied.
 * Done cards are neither, so null.
 */
function readinessOf(
  card: KanbanCard,
  statusById: Map<string, string>
): KanbanCardReadiness | null {
  if (card.status === DONE_STATUS) return null
  if (card.blocked) return 'blocked'
  const open = openDependencies(card.dependsOn, (id) => statusById.get(id)).length > 0
  return open ? 'blocked' : 'ready'
}

function readinessMatches(
  picked: Set<KanbanCardReadiness>,
  readiness: KanbanCardReadiness | null
): boolean {
  return readiness !== null && picked.has(readiness)
}

/** One test for the picked recency buckets (OR), against the card's `updated` time. */
function recencyTest(buckets: KanbanCardRecency[]): (updated: string) => boolean {
  const now = Date.now()
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  return (updated) => {
    const at = Date.parse(updated)
    if (Number.isNaN(at)) return false
    return buckets.some((b) =>
      b === 'today'
        ? at >= midnight
        : b === 'week'
          ? at >= now - 7 * DAY_MS
          : at < now - STALE_DAYS * DAY_MS
    )
  }
}

/** Why a card is leaving the column that currently shows it. */
export type KanbanCardExitIntent = 'delete' | 'move'

interface KanbanCardExitMark {
  kind: KanbanCardExitIntent
  /** `Date.now()` when the intent was recorded. */
  at: number
}

/** Drop an intent that the leave hook never cleared. */
const EXIT_INTENT_TTL_MS = 2000
/**
 * A refresh can land while the card is still in the snapshot (a move keeps it,
 * in another column). Keep a fresh intent so the leave hook can read it; after
 * this, a card that never left is cleared on the next refresh.
 */
const EXIT_INTENT_REFRESH_GRACE_MS = 1500

export const useKanbanStore = defineStore('kanban', () => {
  const appStore = useAppStore()

  // ── state ──────────────────────────────────────────────────────────────────
  const snapshot = ref<KanbanBoardSnapshot | null>(null)
  const loading = ref(false)
  /** True once at least one `load()` attempt has settled for the current space. */
  const hasLoaded = ref(false)
  const refreshing = ref(false)
  const error = ref<string | null>(null)

  // ── per-space view state ────────────────────────────────────────────────────
  // Kept warm per live space across switches; dropped only when a space closes.
  const viewSlots = spaceSlots(() => ({
    /** taskIds of currently-selected cards. */
    selectedCardIds: new Set<string>(),
    /** The column with an active selection — drives the column highlight + Enter-to-add. */
    selectedColumnId: null as string | null,
    /** Anchor card for shift-range selection. */
    selectionAnchor: null as string | null,
    /** Mode of the most recent `selectCard` gesture (used to live-sync Bottom Split on plain single-click). */
    lastSelectionMode: null as 'replace' | 'toggle' | 'range' | null,
    /**
     * Active Scope Deck selection: `'all'`, `'live'`, `'triage'`, `'workstreams'`,
     * or a specific workstream tag (e.g. `'WS51'`). View-only state.
     */
    activeScope: 'all' as KanbanScope,
    /**
     * Board-wide filter shared by the board and list views. View-only state —
     * never written back to a card, and not persisted across sessions.
     */
    boardFilter: { ...EMPTY_KANBAN_BOARD_FILTER } as KanbanBoardFilter,
    /**
     * Per-column display sorts, keyed by column id. A column absent from the map
     * (or set back to manual `order`) sorts by drag order. View-only state — never
     * written back to a card, and not persisted across sessions.
     */
    columnSort: {} as Record<string, KanbanColumnSort>,
    /**
     * Tag last assigned via create/edit, used to default the inline quick-add when
     * `forceAssignment` is on. Resets to null when that stream is deleted.
     */
    lastUsedWorkstream: null as string | null
  }))

  // ── selection (board-wide view state) ───────────────────────────────────────
  const selectedCardIds = viewSlots.field('selectedCardIds')
  const selectedColumnId = viewSlots.field('selectedColumnId')
  const selectionAnchor = viewSlots.field('selectionAnchor')
  const lastSelectionMode = viewSlots.field('lastSelectionMode')
  /** Column whose inline "add card" input is open (e.g. Enter on a selected column). */
  const addingInColumnId = ref<string | null>(null)
  /** Card whose title is being edited inline (F2 or the context menu's Rename). */
  const renamingCardId = ref<string | null>(null)
  /** Text for the board's polite live region: the last keyboard move (see `announce`). */
  const announcement = ref('')

  const activeScope = viewSlots.field('activeScope')
  const boardFilter = viewSlots.field('boardFilter')
  const columnSort = viewSlots.field('columnSort')

  /**
   * Removal intent per taskId, set before the card drops out of a column.
   * `delete` tints the leave red; `move` (and a missing entry) fades. Cleared
   * when the leave finishes. Never written back to the card.
   */
  const exitIntent = ref<Record<string, KanbanCardExitMark>>({})

  /**
   * taskIds with an in-flight optimistic move. A watcher refetch must not clobber
   * these — the on-disk copy may still be the pre-move state until the IPC lands.
   */
  const pendingMoves = new Set<string>()

  let unsubscribe: (() => void) | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  /**
   * Chat widgets read the board without the panel open. Once one has asked
   * (`ensureLoaded`), the watchers outlive the panel's unmount `teardown()`.
   */
  let retained = false
  let ensuring: Promise<void> | null = null
  let initInFlight: Promise<void> | null = null
  /** Incremented on space leave so in-flight IPC responses from the previous space are discarded. */
  let spaceEpoch = 0

  // ── workstreams (W4) ────────────────────────────────────────────────────────
  /** The effective workstream registry snapshot (registry + resolved config). */
  const workstreamSnapshot = ref<WorkstreamSnapshot | null>(null)
  const lastUsedWorkstream = viewSlots.field('lastUsedWorkstream')
  /** Stream the List view should scroll to once; it clears this when done. */
  const focusedStream = ref<string | null>(null)
  /** Recently opened workstream tags (newest first), persisted per project in localStorage. */
  const recentWorkstreams = ref<string[]>([])

  function recentWorkstreamsKey(): string | null {
    const path = appStore.currentProject?.path
    return path ? `kleron-kanban-recent-workstreams:${path}` : null
  }

  function loadRecentWorkstreams(): void {
    const key = recentWorkstreamsKey()
    if (!key || typeof localStorage === 'undefined') {
      recentWorkstreams.value = []
      return
    }
    try {
      const raw = localStorage.getItem(key)
      const parsed = raw ? JSON.parse(raw) : []
      recentWorkstreams.value = Array.isArray(parsed)
        ? parsed.filter((t): t is string => typeof t === 'string').slice(0, MAX_RECENT_WORKSTREAMS)
        : []
    } catch {
      // Corrupt or hand-edited localStorage value: start the recents list fresh.
      recentWorkstreams.value = []
    }
  }

  function persistRecentWorkstreams(): void {
    const key = recentWorkstreamsKey()
    if (key && typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(recentWorkstreams.value))
    }
  }

  function recordWorkstreamVisit(tag: string): void {
    const clean = tag.trim()
    if (!clean || BUILT_IN_SCOPE_KEYS.has(clean)) return
    recentWorkstreams.value = [clean, ...recentWorkstreams.value.filter((t) => t !== clean)].slice(
      0,
      MAX_RECENT_WORKSTREAMS
    )
    persistRecentWorkstreams()
  }

  let wsUnsubscribe: (() => void) | null = null

  // ── getters ────────────────────────────────────────────────────────────────
  const board = computed(() => snapshot.value?.board ?? null)

  const columns = computed<KanbanColumn[]>(() =>
    [...(snapshot.value?.board.columns ?? [])].sort((a, b) => a.order - b.order)
  )

  /** Column title for a status id; triage and unknown ids fall back to a label. */
  const columnTitle = computed(() => {
    const index = new Map(columns.value.map((c) => [c.id, c.title]))
    return (status: string): string =>
      index.get(status) ?? (status === TRIAGE_STATUS ? 'Triage' : status)
  })

  const allCards = computed<KanbanCard[]>(() => snapshot.value?.cards ?? [])

  /** Within-column sort mirroring the main-process listing (order, then created). */
  function compareCards(a: KanbanCard, b: KanbanCard): number {
    if (a.order !== b.order) return a.order - b.order
    return a.created.localeCompare(b.created)
  }

  /** Board cards grouped by column id, each column sorted; excludes triage cards. */
  const cardsByColumn = computed<Record<string, KanbanCard[]>>(() => {
    const map: Record<string, KanbanCard[]> = {}
    for (const col of columns.value) map[col.id] = []
    for (const card of allCards.value) {
      if (card.status === TRIAGE_STATUS) continue
      ;(map[card.status] ??= []).push(card)
    }
    for (const id of Object.keys(map)) map[id].sort(compareCards)
    return map
  })

  /** Off-board triage items (status === `triage`). */
  const triageCards = computed<KanbanCard[]>(() =>
    allCards.value.filter((c) => c.status === TRIAGE_STATUS)
  )

  /** Board cards that are currently live (bound/running/merge-ready worktree) or blocked. */
  const liveCards = computed<KanbanCard[]>(() =>
    allCards.value.filter(
      (c) =>
        c.status !== TRIAGE_STATUS &&
        (Boolean(c.blocked) || cardWorktreeSnapshot(c.taskId).state !== 'unbound')
    )
  )

  /** Triage cards grouped by kind, with empty buckets preserved for stable UIs. */
  const triageByKind = computed<Record<KanbanTriageKind, KanbanCard[]>>(() => {
    const map = Object.fromEntries(TRIAGE_KINDS.map((k) => [k, [] as KanbanCard[]])) as Record<
      KanbanTriageKind,
      KanbanCard[]
    >
    for (const card of triageCards.value) {
      const kind = card.triageKind ?? 'suggestion'
      ;(map[kind] ??= []).push(card)
    }
    return map
  })

  /** Lookup a card by its taskId (undefined if absent). */
  const cardByTaskId = computed(() => {
    const index = new Map(allCards.value.map((c) => [c.taskId, c]))
    return (taskId: string): KanbanCard | undefined => index.get(taskId)
  })

  // ── workstream getters ──────────────────────────────────────────────────────
  /** The resolved workstreams (registry order), empty until the snapshot loads. */
  const workstreams = computed<Workstream[]>(() =>
    [...(workstreamSnapshot.value?.workstreams ?? [])].sort((a, b) => a.order - b.order)
  )

  /**
   * Effective config — the project override when active, else the global
   * defaults. Falls back to the built-in defaults before the snapshot lands so
   * `forceAssignment` reads false rather than throwing.
   */
  const workstreamConfig = computed<WorkstreamConfig>(
    () => workstreamSnapshot.value?.config ?? DEFAULT_WORKSTREAM_CONFIG
  )

  /** tag → Workstream lookup (undefined for unknown/cleared tags). */
  const workstreamByTag = computed(() => {
    const index = new Map(workstreams.value.map((w) => [w.tag, w]))
    return (tag: string | undefined): Workstream | undefined => (tag ? index.get(tag) : undefined)
  })

  /**
   * Board cards grouped by workstream tag, plus an `__unassigned__` bucket for
   * cards with no workstream. Excludes triage cards (they aren't on the board).
   */
  const cardsByWorkstream = computed<Record<string, KanbanCard[]>>(() => {
    const map: Record<string, KanbanCard[]> = { [UNASSIGNED_WORKSTREAM]: [] }
    for (const w of workstreams.value) map[w.tag] = []
    for (const card of allCards.value) {
      if (card.status === TRIAGE_STATUS) continue
      const key = card.workstream ?? UNASSIGNED_WORKSTREAM
      ;(map[key] ??= []).push(card)
    }
    for (const id of Object.keys(map)) map[id].sort(compareCards)
    return map
  })

  /**
   * Recently opened workstream tags that still exist in the registry, newest first.
   */
  const recentWorkstreamTags = computed<string[]>(() => {
    const valid = new Set(workstreams.value.map((w) => w.tag))
    return recentWorkstreams.value.filter((tag) => valid.has(tag))
  })

  /**
   * Workstream tags currently being worked: at least one non-triage card in
   * `in-progress` or with an active worktree/chat binding. Ordered by registry order.
   */
  const activeWorkstreamTags = computed<string[]>(() => {
    const active = new Set<string>()
    for (const card of allCards.value) {
      if (card.status === TRIAGE_STATUS || !card.workstream) continue
      if (card.status === 'in-progress' || cardWorktreeSnapshot(card.taskId).state !== 'unbound') {
        active.add(card.workstream)
      }
    }
    return workstreams.value.filter((w) => active.has(w.tag)).map((w) => w.tag)
  })

  /** Predicate getter: is this card selected? */
  const isCardSelected = computed(
    () =>
      (taskId: string): boolean =>
        selectedCardIds.value.has(taskId)
  )
  /** The selected cards as resolved objects (ids no longer on the board filtered out). */
  const selectedCards = computed<KanbanCard[]>(() =>
    [...selectedCardIds.value]
      .map((id) => cardByTaskId.value(id))
      .filter((c): c is KanbanCard => !!c)
  )
  /** Count of selected cards still present on the board. */
  const selectedCount = computed(() => selectedCards.value.length)
  /** Whether any selected cards are still present on the board. */
  const hasCardSelection = computed(() => selectedCount.value > 0)

  // ── internals ───────────────────────────────────────────────────────────────
  /** One past the highest order in a column, for appending (mirrors the service). */
  function nextOrderInColumn(status: string): number {
    const orders = allCards.value.filter((c) => c.status === status).map((c) => c.order)
    return orders.length === 0 ? 0 : Math.max(...orders) + 1
  }

  function replaceCard(taskId: string, next: KanbanCard): void {
    const cur = snapshot.value
    if (!cur) return
    const at = cur.cards.findIndex((c) => c.taskId === taskId)
    if (at === -1) return
    const cards = [...cur.cards]
    cards[at] = next
    snapshot.value = { ...cur, cards }
  }

  /**
   * Merge a fresh server snapshot into local state without clobbering newer local
   * work: in-flight optimistic moves win outright, and a local card whose
   * `updated` is strictly newer than the server's is kept (the watcher hasn't seen
   * the on-disk write yet). Everything else takes the server copy.
   */
  function reconcile(next: KanbanBoardSnapshot | null): void {
    const local = snapshot.value
    if (!next || !local) {
      snapshot.value = next
      return
    }
    const localById = new Map(local.cards.map((c) => [c.taskId, c]))
    const merged: KanbanCard[] = next.cards.map((serverCard) => {
      const localCard = localById.get(serverCard.taskId)
      if (!localCard) return serverCard
      if (pendingMoves.has(serverCard.taskId)) return localCard
      if (Date.parse(localCard.updated) > Date.parse(serverCard.updated)) return localCard
      return serverCard
    })
    // Preserve in-flight cards that momentarily vanished from the server snapshot
    // (e.g. mid-move file rename) so an optimistic move never flickers out.
    for (const taskId of pendingMoves) {
      if (!next.cards.some((c) => c.taskId === taskId) && localById.has(taskId)) {
        merged.push(localById.get(taskId) as KanbanCard)
      }
    }
    snapshot.value = { ...next, cards: merged }
  }

  function setExitIntent(taskId: string, kind: KanbanCardExitIntent): void {
    const at = Date.now()
    exitIntent.value = { ...exitIntent.value, [taskId]: { kind, at } }
    setTimeout(() => {
      const entry = exitIntent.value[taskId]
      if (entry && entry.at === at) clearExitIntent(taskId)
    }, EXIT_INTENT_TTL_MS)
  }

  /** The active removal intent, or undefined when none is set or it has expired. */
  function exitIntentFor(taskId: string): KanbanCardExitIntent | undefined {
    const entry = exitIntent.value[taskId]
    if (!entry) return undefined
    if (Date.now() - entry.at > EXIT_INTENT_TTL_MS) {
      clearExitIntent(taskId)
      return undefined
    }
    return entry.kind
  }

  /** Drop one card's removal intent. Safe to call when none is recorded. */
  function clearExitIntent(taskId: string): void {
    if (!exitIntent.value[taskId]) return
    const next = { ...exitIntent.value }
    delete next[taskId]
    exitIntent.value = next
  }

  /**
   * Forget intents older than the TTL, and intents whose card is still on the
   * board after the grace window (the leave never happened). A card that just
   * moved stays in the snapshot, so a fresh intent is kept for the leave hook.
   */
  function pruneExitIntents(): void {
    const now = Date.now()
    const present = new Set((snapshot.value?.cards ?? []).map((c) => c.taskId))
    const next = { ...exitIntent.value }
    let changed = false
    for (const [id, entry] of Object.entries(next)) {
      const age = now - entry.at
      const expired = age > EXIT_INTENT_TTL_MS
      const stayed = present.has(id) && age >= EXIT_INTENT_REFRESH_GRACE_MS
      if (expired || stayed) {
        delete next[id]
        changed = true
      }
    }
    if (changed) exitIntent.value = next
  }

  // ── actions ──────────────────────────────────────────────────────────────────
  /** Initial board fetch (replaces state wholesale; surfaces errors). */
  async function load(): Promise<void> {
    const epoch = spaceEpoch
    if (!snapshot.value) loading.value = true
    error.value = null
    try {
      const next = await window.api.kanbanGetBoard()
      if (epoch !== spaceEpoch) return
      snapshot.value = next
      reportChecksState()
    } catch (e) {
      if (epoch !== spaceEpoch) return
      error.value = e instanceof Error ? e.message : String(e)
    } finally {
      if (epoch === spaceEpoch) {
        loading.value = false
        hasLoaded.value = true
        pruneExitIntents()
      }
    }
  }

  /** Watcher-triggered refetch — reconciles rather than replacing, stays silent. */
  async function refresh(): Promise<void> {
    const epoch = spaceEpoch
    refreshing.value = true
    try {
      const next = await window.api.kanbanGetBoard()
      if (epoch !== spaceEpoch) return
      reconcile(next)
      reportChecksState()
    } catch {
      // Silent — keep the current snapshot; the next watcher event will retry.
    } finally {
      if (epoch === spaceEpoch) {
        refreshing.value = false
        pruneExitIntents()
      }
    }
  }

  /**
   * Report a malformed `checks.json` once per distinct error (WS43-3). A fixed
   * file clears the record, so breaking it again reports again.
   */
  function reportChecksState(): void {
    const checks = snapshot.value?.checks
    if (checks?.status !== 'invalid') {
      if (checks) reportedChecksErrors.clear()
      return
    }
    if (reportedChecksErrors.has(checks.error)) return
    reportedChecksErrors.add(checks.error)
    notifyError({
      title: '.kleron/checks.json is not valid',
      description: `${checks.error}. Checks won't run until the file is fixed.`
    })
  }

  /** Write the suggested `checks.json` (the board banner's accept), then show the new board. */
  async function setUpChecks(): Promise<void> {
    reconcile(await window.api.kanbanSetUpChecks())
  }

  /** Create the board on disk, then load it. */
  async function initBoard(options?: KanbanInitOptions): Promise<void> {
    await window.api.kanbanInit(options)
    await load()
  }

  /** Fetch the workstream registry snapshot (silent — workstreams are optional). */
  async function loadWorkstreams(): Promise<void> {
    const epoch = spaceEpoch
    try {
      const snap = await window.api.workstreamGetSnapshot()
      if (epoch !== spaceEpoch) return
      workstreamSnapshot.value = snap
      // Drop a stale last-used pointer if its stream no longer exists.
      if (
        lastUsedWorkstream.value &&
        !snap.workstreams.some((w) => w.tag === lastUsedWorkstream.value)
      ) {
        lastUsedWorkstream.value = null
      }
    } catch {
      // Keep the current snapshot; the next change event will retry.
    }
  }

  /** Record the tag last assigned via create/edit (for quick-add defaulting). */
  function setLastUsedWorkstream(tag: string | null): void {
    lastUsedWorkstream.value = tag && tag.trim() ? tag : null
  }

  /**
   * Optimistically move a card to `status` at insertion index `order` (the index
   * doubles as the persisted order — the service stores it directly). Rolls back
   * on IPC failure and rethrows so callers can surface a toast.
   */
  async function moveCard(taskId: string, status: string, order?: number): Promise<void> {
    const snap = snapshot.value
    if (!snap) return
    const prev = snap.cards.find((c) => c.taskId === taskId)
    if (!prev) return

    const targetOrder = order ?? nextOrderInColumn(status)
    if (prev.status === status && prev.order === targetOrder) return

    // Same-column reorders stay mounted. A status change leaves the source
    // column; record it before `replaceCard` mutates the list.
    const leavesColumn = prev.status !== status
    if (leavesColumn) setExitIntent(taskId, 'move')

    // Bump `updated` so reconcile treats the optimistic copy as newer than disk.
    const optimistic: KanbanCard = {
      ...prev,
      status,
      order: targetOrder,
      updated: new Date().toISOString()
    }
    pendingMoves.add(taskId)
    replaceCard(taskId, optimistic)

    try {
      const serverCard = await window.api.kanbanMoveCard(taskId, status, order)
      replaceCard(taskId, serverCard)
    } catch (e) {
      replaceCard(taskId, prev)
      if (leavesColumn) clearExitIntent(taskId)
      throw e
    } finally {
      pendingMoves.delete(taskId)
    }
  }

  /**
   * Move several cards into `status` starting at insertion index `startIndex`,
   * preserving their relative order. Used by multi-select drag. A status change
   * records a `move` exit intent inside {@link moveCard}.
   */
  async function moveCards(taskIds: string[], status: string, startIndex: number): Promise<void> {
    const ordered = [...taskIds].sort((a, b) => {
      const ca = cardByTaskId.value(a)
      const cb = cardByTaskId.value(b)
      return (ca?.order ?? 0) - (cb?.order ?? 0)
    })
    let index = startIndex
    for (const id of ordered) {
      await moveCard(id, status, index++)
    }
  }

  // ── selection actions ─────────────────────────────────────────────────────
  /** Drop any selected card IDs or anchor no longer visible under the active scope/filter. */
  function pruneHiddenSelection(): void {
    // Don't wipe a space's saved selection while the board snapshot is unloaded
    // (e.g. during a space switch before the incoming space's board has loaded).
    if (!snapshot.value) return
    const visible = visibleCardIds.value
    if (selectedCardIds.value.size > 0) {
      let pruned = false
      const next = new Set<string>()
      for (const id of selectedCardIds.value) {
        if (visible.has(id)) next.add(id)
        else pruned = true
      }
      if (pruned) selectedCardIds.value = next
    }
    if (selectionAnchor.value && !visible.has(selectionAnchor.value)) {
      selectionAnchor.value = null
    }
  }

  /**
   * Select a card. `replace` (default) selects only it; `toggle` adds/removes it
   * (Cmd/Ctrl-click); `range` selects from the anchor to it within `orderedIds`
   * when supplied (List view), or within the same column's **visible** cards
   * (Board view). Selecting a card also selects its parent column. Hidden cards
   * are never selected.
   */
  function selectCard(
    taskId: string,
    mode: 'replace' | 'toggle' | 'range' = 'replace',
    orderedIds?: readonly string[]
  ): void {
    const card = cardByTaskId.value(taskId)
    if (!card || !visibleCardIds.value.has(taskId)) return

    if (mode === 'toggle') {
      const next = new Set(selectedCardIds.value)
      if (next.has(taskId)) next.delete(taskId)
      else next.add(taskId)
      selectedCardIds.value = next
      selectionAnchor.value = taskId
    } else if (mode === 'range' && selectionAnchor.value) {
      let ids: string[]
      if (orderedIds) {
        ids = orderedIds.filter((id) => visibleCardIds.value.has(id))
      } else {
        const anchor = cardByTaskId.value(selectionAnchor.value)
        ids =
          anchor && anchor.status === card.status
            ? (visibleCardsByColumn.value[card.status]?.map((c) => c.taskId) ?? [])
            : []
      }
      const a = ids.indexOf(selectionAnchor.value)
      const b = ids.indexOf(taskId)
      if (a !== -1 && b !== -1) {
        const [lo, hi] = a <= b ? [a, b] : [b, a]
        selectedCardIds.value = new Set(ids.slice(lo, hi + 1))
      } else {
        selectedCardIds.value = new Set([taskId])
        selectionAnchor.value = taskId
      }
    } else {
      selectedCardIds.value = new Set([taskId])
      selectionAnchor.value = taskId
    }
    lastSelectionMode.value = mode
    selectedColumnId.value = card.status
    addingInColumnId.value = null
  }

  /** Select a whole column (clears any card selection). */
  function selectColumn(columnId: string): void {
    selectedCardIds.value = new Set()
    selectionAnchor.value = null
    lastSelectionMode.value = null
    selectedColumnId.value = columnId
  }

  /**
   * Select every **visible** card in a column; if all visible cards in the column
   * are already selected, clear instead (toggle). Also marks the column active.
   */
  function selectAllInColumn(columnId: string): void {
    const ids = visibleCardsByColumn.value[columnId]?.map((c) => c.taskId) ?? []
    const allSelected = ids.length > 0 && ids.every((id) => selectedCardIds.value.has(id))
    if (allSelected) {
      selectedCardIds.value = new Set()
      selectionAnchor.value = null
    } else {
      selectedCardIds.value = new Set(ids)
      selectionAnchor.value = ids[ids.length - 1] ?? null
    }
    selectedColumnId.value = columnId
    addingInColumnId.value = null
  }

  /**
   * Select every **visible** card belonging to `workstreamKey` (a tag or
   * {@link UNASSIGNED_WORKSTREAM}) within a column; toggles off if that group is
   * already fully selected.
   */
  function selectGroupInColumn(columnId: string, workstreamKey: string): void {
    const ids = (visibleCardsByColumn.value[columnId] ?? [])
      .filter((c) => (c.workstream ?? UNASSIGNED_WORKSTREAM) === workstreamKey)
      .map((c) => c.taskId)
    const allSelected =
      ids.length > 0 &&
      selectedCardIds.value.size === ids.length &&
      ids.every((id) => selectedCardIds.value.has(id))
    if (allSelected) {
      selectedCardIds.value = new Set()
      selectionAnchor.value = null
    } else {
      selectedCardIds.value = new Set(ids)
      selectionAnchor.value = ids[ids.length - 1] ?? null
    }
    selectedColumnId.value = columnId
    addingInColumnId.value = null
  }

  /** Clear all selection and any open inline add. */
  function clearSelection(): void {
    selectedCardIds.value = new Set()
    selectionAnchor.value = null
    lastSelectionMode.value = null
    selectedColumnId.value = null
    addingInColumnId.value = null
  }

  /** Open (or close, with null) a column's inline add-card input. */
  function setAddingColumn(columnId: string | null): void {
    addingInColumnId.value = columnId
  }

  /** Start (or end, with null) the inline title edit on a card. */
  function setRenamingCard(taskId: string | null): void {
    renamingCardId.value = taskId
  }

  /**
   * Say something in the board's live region. A repeat of the last text is
   * cleared first, so screen readers announce it again.
   */
  function announce(text: string): void {
    if (announcement.value === text) {
      announcement.value = ''
      queueMicrotask(() => (announcement.value = text))
    } else {
      announcement.value = text
    }
  }

  // ── board filter ─────────────────────────────────────────────────────────────
  /**
   * Prepared per-card search fields, built once per snapshot so each keystroke
   * scans structured fields with fuzzy matching and keeps long bodies/ULIDs
   * substring-only (avoiding noisy subsequence false positives).
   */
  const searchIndex = computed(() => {
    const index = new Map<string, { fuzzyFields: string[]; substringFields: string[] }>()
    for (const c of allCards.value) {
      const fuzzyFields = [
        c.workstreamId,
        c.workstream,
        c.title,
        c.agent,
        c.wave,
        c.repo,
        c.branch,
        c.ticketKey,
        ...c.labels
      ]
        .filter((v): v is string => Boolean(v))
        .map((v) => v.toLowerCase())
      const substringFields = [c.taskId, c.body]
        .filter((v): v is string => Boolean(v))
        .map((v) => v.toLowerCase())
      index.set(c.taskId, { fuzzyFields, substringFields })
    }
    return index
  })

  /** Facets currently constraining the board (text excluded). */
  const boardFacetCount = computed(() => {
    const f = boardFilter.value
    return (
      f.priorities.length +
      f.agents.length +
      f.efforts.length +
      f.workstreams.length +
      f.labels.length +
      f.workStates.length +
      f.readiness.length +
      f.updated.length
    )
  })

  const boardFilterActive = computed(
    () => boardFacetCount.value > 0 || boardFilter.value.text.trim().length > 0
  )

  /** The card predicate for the current filter; null when nothing filters. */
  const boardMatcher = computed<((card: KanbanCard) => boolean) | null>(() => {
    if (!boardFilterActive.value) return null
    const f = boardFilter.value
    const terms = f.text.toLowerCase().split(/\s+/).filter(Boolean)
    const index = searchIndex.value
    const priorities = new Set<string>(f.priorities)
    const agents = new Set(f.agents)
    const efforts = new Set(f.efforts)
    const workstreams = new Set(f.workstreams)
    const labels = new Set(f.labels)
    const workStates = new Set(f.workStates)
    const readiness = new Set(f.readiness)
    const statusById = readiness.size
      ? new Map(allCards.value.map((c) => [c.taskId, c.status]))
      : null
    const recency = f.updated.length ? recencyTest(f.updated) : null
    // An empty facet passes everything; an unset field matches the "none" choice.
    const facet = (set: Set<string>, value: string | undefined): boolean =>
      !set.size || set.has(value || KANBAN_FILTER_UNSET)
    const matchesTerms = (taskId: string): boolean => {
      if (!terms.length) return true
      const entry = index.get(taskId)
      if (!entry) return false
      return terms.every(
        (t) =>
          entry.fuzzyFields.some((field) => fuzzyScoreLoose(t, field) > 0) ||
          entry.substringFields.some((field) => field.includes(t))
      )
    }
    return (c) =>
      facet(priorities, c.priority) &&
      facet(agents, c.agent) &&
      facet(efforts, c.effort) &&
      facet(workstreams, c.workstream) &&
      (!labels.size || c.labels.some((l) => labels.has(l))) &&
      (!workStates.size || workStates.has(cardWorktreeSnapshot(c.taskId).state)) &&
      (!statusById || readinessMatches(readiness, readinessOf(c, statusById))) &&
      (!recency || recency(c.updated)) &&
      matchesTerms(c.taskId)
  })

  /** Narrow a card list by the board filter; the input itself when nothing filters. */
  function filterBoardCards(cards: KanbanCard[]): KanbanCard[] {
    const match = boardMatcher.value
    return match ? cards.filter(match) : cards
  }

  /** Whether a board card belongs to the currently active Scope Deck scope. */
  function matchesScope(card: KanbanCard, scope: KanbanScope): boolean {
    if (scope === 'all') return card.status !== TRIAGE_STATUS
    if (scope === 'live') {
      return (
        card.status !== TRIAGE_STATUS &&
        (Boolean(card.blocked) || cardWorktreeSnapshot(card.taskId).state !== 'unbound')
      )
    }
    if (scope === 'triage') return card.status === TRIAGE_STATUS
    if (scope === 'workstreams') return false
    return card.status !== TRIAGE_STATUS && card.workstream === scope
  }

  /**
   * Currently visible board cards per column: active scope + board filter +
   * per-column display sort. Single source of truth for rendering and
   * filter-safe selection (WS51-1).
   */
  const visibleCardsByColumn = computed<Record<string, KanbanCard[]>>(() => {
    const scope = activeScope.value
    const match = boardMatcher.value
    const map: Record<string, KanbanCard[]> = {}
    for (const col of columns.value) {
      const base = cardsByColumn.value[col.id] ?? []
      if (scope === 'triage' || scope === 'workstreams') {
        map[col.id] = []
        continue
      }
      const scoped = scope === 'all' ? base : base.filter((c) => matchesScope(c, scope))
      const filtered = match ? scoped.filter(match) : scoped
      map[col.id] = sortColumnCards(col.id, filtered)
    }
    return map
  })

  /** Flat list of currently visible cards in visual order (columns order, or triage). */
  const visibleCards = computed<KanbanCard[]>(() => {
    if (activeScope.value === 'triage') {
      return filterBoardCards(triageCards.value)
    }
    if (activeScope.value === 'workstreams') return []
    const out: KanbanCard[] = []
    for (const col of columns.value) {
      const list = visibleCardsByColumn.value[col.id]
      if (list) out.push(...list)
    }
    return out
  })

  /** Fast membership lookup for currently visible cards. */
  const visibleCardIds = computed<Set<string>>(
    () => new Set(visibleCards.value.map((c) => c.taskId))
  )

  /**
   * Each column's visible cards clustered by workstream (registry order, with
   * unassigned last). Only non-empty groups are emitted.
   */
  const visibleGroupsByColumn = computed<Record<string, KanbanWorkstreamGroup[]>>(() => {
    const wsOrder = new Map(workstreams.value.map((w, i) => [w.tag, i]))
    const result: Record<string, KanbanWorkstreamGroup[]> = {}
    for (const col of columns.value) {
      const cards = visibleCardsByColumn.value[col.id] ?? []
      const buckets = new Map<string, KanbanCard[]>()
      for (const card of cards) {
        const key = card.workstream ?? UNASSIGNED_WORKSTREAM
        const list = buckets.get(key)
        if (list) list.push(card)
        else buckets.set(key, [card])
      }
      const keys = [...buckets.keys()].sort((a, b) => {
        if (a === UNASSIGNED_WORKSTREAM) return 1
        if (b === UNASSIGNED_WORKSTREAM) return -1
        const oa = wsOrder.get(a) ?? Number.MAX_SAFE_INTEGER
        const ob = wsOrder.get(b) ?? Number.MAX_SAFE_INTEGER
        return oa !== ob ? oa - ob : a.localeCompare(b)
      })
      result[col.id] = keys.map((key) => ({
        key,
        workstream: key === UNASSIGNED_WORKSTREAM ? null : (workstreamByTag.value(key) ?? null),
        cards: buckets.get(key) ?? []
      }))
    }
    return result
  })

  // Keep selection strictly within visible cards even when external board updates
  // or worktree state changes hide a previously selected card.
  watch(visibleCardIds, () => {
    pruneHiddenSelection()
  })

  /** True when the card exists but the board filter hides it (not moved or deleted). */
  function isHiddenByFilter(taskId: string): boolean {
    const match = boardMatcher.value
    const card = match ? allCards.value.find((c) => c.taskId === taskId) : undefined
    return !!card && !match!(card)
  }

  function setActiveScope(scope: KanbanScope): void {
    activeScope.value = scope
    recordWorkstreamVisit(scope)
    pruneHiddenSelection()
  }

  function setBoardFilter(patch: Partial<KanbanBoardFilter>): void {
    boardFilter.value = { ...boardFilter.value, ...patch }
    pruneHiddenSelection()
  }

  function clearBoardFilter(): void {
    boardFilter.value = { ...EMPTY_KANBAN_BOARD_FILTER }
    pruneHiddenSelection()
  }

  /**
   * Set to ask the Scope Deck popover to open (G shortcut / palette command).
   */
  const scopeDeckOpenRequested = ref(false)
  function requestScopeDeckOpen(): void {
    scopeDeckOpenRequested.value = true
  }

  /**
   * Requests the full-canvas Workstreams Manager to open in inline Create or
   * Edit mode (from Scope Deck, Context Strip, or palette commands).
   */
  const workstreamCreateRequested = ref(false)
  const workstreamEditRequestedTag = ref<string | null>(null)
  function requestNewWorkstream(): void {
    activeScope.value = 'workstreams'
    workstreamEditRequestedTag.value = null
    workstreamCreateRequested.value = true
  }
  function requestEditWorkstream(tag: string): void {
    activeScope.value = 'workstreams'
    workstreamCreateRequested.value = false
    workstreamEditRequestedTag.value = tag
  }

  /**
   * Set to ask the toolbar to focus its filter box (palette command). A flag,
   * not a counter, because the toolbar may only mount once the panel opens.
   */
  const filterFocusPending = ref(false)
  function requestFilterFocus(): void {
    filterFocusPending.value = true
  }

  /**
   * Set to ask the local-board migration modal to open (palette command). A flag,
   * not a counter, because the Kanban panel may mount only after the command opens it.
   */
  const localBoardModalPending = ref(false)
  function requestLocalBoardModal(): void {
    localBoardModalPending.value = true
  }

  /**
   * Import / Bind external ticket modal state (WS50-8). Shared on the store so
   * KanbanWorkstreamsManager, KanbanWorkstreamContextStrip, KanbanScopeDeck, and
   * Command Palette can all open the same modal instance mounted in KanbanPanel.
   */
  const importTicketModalOpen = ref(false)
  const importTicketTargetTag = ref<string | null>(null)
  function requestImportTicketModal(workstreamTag?: string | null): void {
    importTicketTargetTag.value = workstreamTag ?? null
    importTicketModalOpen.value = true
  }
  function closeImportTicketModal(): void {
    importTicketModalOpen.value = false
    importTicketTargetTag.value = null
  }

  // ── external ticket snapshots & drift (WS50-9) ───────────────────────────────
  /** Reactive cache of fetched `TicketSnapshotView` records, keyed by workstream tag. */
  const ticketSnapshots = ref<Record<string, TicketSnapshotView>>({})
  /** Tags currently undergoing a remote tracker refresh (for spinner UI). */
  const refreshingTicketTags = ref<Record<string, boolean>>({})
  /** Deduplicates concurrent refresh calls for the same workstream tag. */
  const inFlightTicketRefreshes = new Map<string, Promise<TrackerRefreshResult | null>>()
  /** Workstream tag whose drift diff modal is currently open (null when closed). */
  const driftModalTag = ref<string | null>(null)

  function ticketSnapshotFor(tag: string): TicketSnapshotView | undefined {
    return ticketSnapshots.value[tag]
  }

  function isTicketRefreshing(tag: string): boolean {
    return Boolean(refreshingTicketTags.value[tag])
  }

  function setTicketSnapshot(tag: string, view: TicketSnapshotView | null): void {
    if (view) {
      ticketSnapshots.value = { ...ticketSnapshots.value, [tag]: view }
    } else if (tag in ticketSnapshots.value) {
      const next = { ...ticketSnapshots.value }
      delete next[tag]
      ticketSnapshots.value = next
    }
  }

  function openDriftModal(tag: string): void {
    driftModalTag.value = tag
    if (!ticketSnapshots.value[tag]) {
      void loadTicketSnapshot(tag)
    }
  }

  function closeDriftModal(): void {
    driftModalTag.value = null
  }

  /** Load all cached SQLite ticket snapshots for the current project (quiet on transient error). */
  async function loadTicketSnapshots(): Promise<void> {
    if (typeof window.api.trackerListSnapshots !== 'function') return
    const epoch = spaceEpoch
    const list = await window.api
      .trackerListSnapshots()
      .catch(swallowTransient<TicketSnapshotView[]>([], 'tracker list snapshots'))
    if (epoch !== spaceEpoch) return
    const next: Record<string, TicketSnapshotView> = {}
    for (const item of list) next[item.workstreamTag] = item
    ticketSnapshots.value = next
  }

  /** Fetch a single workstream's cached ticket snapshot from SQLite. */
  async function loadTicketSnapshot(tag: string): Promise<TicketSnapshotView | null> {
    if (typeof window.api.trackerGetSnapshot !== 'function') return null
    const view = await window.api
      .trackerGetSnapshot(tag)
      .catch(swallowTransient<TicketSnapshotView | null>(null, `tracker get snapshot (${tag})`))
    setTicketSnapshot(tag, view)
    return view
  }

  /**
   * Refresh a bound workstream's external ticket.
   * - Passive refreshes (`passive: true`) apply the ~5 min TTL and swallow
   *   transient network failures quietly so offline work never spams toasts.
   * - Manual refreshes (`passive: false`, default) bypass the TTL (`minTtlMs: 0`)
   *   and rethrow errors so the caller can surface `notifyError`.
   */
  async function refreshWorkstreamTicket(
    tag: string,
    opts?: { passive?: boolean; minTtlMs?: number }
  ): Promise<TrackerRefreshResult | null> {
    const ws = workstreamByTag.value(tag)
    if (!ws?.ticket || ws.ticket.provider === 'link') return null
    if (typeof window.api.trackerRefreshWorkstream !== 'function') return null

    const existing = inFlightTicketRefreshes.get(tag)
    if (existing) return existing

    const passive = opts?.passive ?? false
    const minTtlMs = opts?.minTtlMs ?? (passive ? DEFAULT_TRACKER_REFRESH_TTL_MS : 0)

    refreshingTicketTags.value = { ...refreshingTicketTags.value, [tag]: true }
    const task = (async (): Promise<TrackerRefreshResult | null> => {
      try {
        const res = passive
          ? await window.api
              .trackerRefreshWorkstream(tag, { minTtlMs })
              .catch(
                swallowTransient<TrackerRefreshResult | null>(
                  null,
                  `tracker passive refresh (${tag})`
                )
              )
          : await window.api.trackerRefreshWorkstream(tag, { minTtlMs })
        if (res) {
          setTicketSnapshot(tag, res.snapshot)
        }
        return res
      } finally {
        inFlightTicketRefreshes.delete(tag)
        if (tag in refreshingTicketTags.value) {
          const next = { ...refreshingTicketTags.value }
          delete next[tag]
          refreshingTicketTags.value = next
        }
      }
    })()

    inFlightTicketRefreshes.set(tag, task)
    return task
  }

  /** Refresh every non-link bound workstream in the active project. */
  async function refreshAllBoundWorkstreams(opts?: {
    passive?: boolean
    minTtlMs?: number
  }): Promise<{
    total: number
    refreshed: number
    driftCount: number
    failed: Array<{ tag: string; error: unknown }>
  }> {
    const targets = workstreams.value.filter((ws) => ws.ticket && ws.ticket.provider !== 'link')
    let refreshed = 0
    let driftCount = 0
    const failed: Array<{ tag: string; error: unknown }> = []

    await Promise.all(
      targets.map(async (ws) => {
        try {
          const res = await refreshWorkstreamTicket(ws.tag, opts)
          if (res?.refreshed) refreshed++
          if (res?.hasDrift) driftCount++
        } catch (error) {
          failed.push({ tag: ws.tag, error })
        }
      })
    )

    return { total: targets.length, refreshed, driftCount, failed }
  }

  /** Advance the reviewed baseline to current and clear `hasDrift`. Rethrows on failure. */
  async function markTicketDriftReviewed(tag: string): Promise<TicketSnapshotView | null> {
    const view = await window.api.trackerMarkDriftReviewed(tag)
    if (view) setTicketSnapshot(tag, view)
    await loadWorkstreams()
    return view
  }

  /** Unbind an external ticket from a workstream and drop its cached snapshot. Rethrows on failure. */
  async function unbindWorkstreamTicket(tag: string): Promise<boolean> {
    const ok = await window.api.trackerUnbindWorkstream(tag)
    setTicketSnapshot(tag, null)
    if (driftModalTag.value === tag) driftModalTag.value = null
    await loadWorkstreams()
    return ok
  }

  // ── per-column display sort ──────────────────────────────────────────────────
  /** The active sort for a column (manual drag order when none is set). */
  function columnSortFor(columnId: string): KanbanColumnSort {
    return columnSort.value[columnId] ?? DEFAULT_KANBAN_COLUMN_SORT
  }

  /** Predicate getter: is a non-manual display sort active on this column? */
  const isColumnSorted = computed(
    () =>
      (columnId: string): boolean =>
        (columnSort.value[columnId]?.key ?? 'order') !== 'order'
  )

  /** Set a column's display sort; a manual ascending sort drops the entry (default). */
  function setColumnSort(columnId: string, sort: KanbanColumnSort): void {
    const next = { ...columnSort.value }
    if (sort.key === 'order' && sort.dir === 'asc') delete next[columnId]
    else next[columnId] = sort
    columnSort.value = next
  }

  /**
   * Apply a column's display sort to a card list, returning a NEW array (never
   * mutates the input). Manual (`order`) falls back to the canonical within-column
   * comparison; other keys sort by the chosen field with a stable `order` tiebreak
   * so equal keys keep their drag order.
   */
  function sortColumnCards(columnId: string, cards: KanbanCard[]): KanbanCard[] {
    const s = columnSort.value[columnId]
    const sorted = [...cards]
    if (!s || s.key === 'order') return sorted.sort(compareCards)
    const dir = s.dir === 'desc' ? -1 : 1
    return sorted.sort((a, b) => {
      let cmp = 0
      if (s.key === 'created') cmp = a.created.localeCompare(b.created)
      else if (s.key === 'title')
        cmp = a.title.localeCompare(b.title, undefined, { sensitivity: 'base' })
      else if (s.key === 'priority')
        cmp = KANBAN_PRIORITY_RANK[a.priority] - KANBAN_PRIORITY_RANK[b.priority]
      if (cmp === 0) return compareCards(a, b)
      return cmp * dir
    })
  }

  /** Create a card, then reconcile. Rethrows on failure. */
  async function createCard(input: KanbanCardCreate): Promise<KanbanCard> {
    const card = await window.api.kanbanCreateCard(input)
    await refresh()
    return card
  }

  /** Patch a card, then reconcile. Rethrows on failure. */
  async function updateCard(taskId: string, patch: KanbanCardUpdate): Promise<KanbanCard> {
    const prev = cardByTaskId.value(taskId)
    const leavesColumn = !!prev && patch.status !== undefined && patch.status !== prev.status
    const card = await window.api.kanbanUpdateCard(taskId, patch)
    // Status edits leave the old column on refresh, not via an optimistic write.
    if (leavesColumn) setExitIntent(taskId, 'move')
    replaceCard(taskId, card)
    await refresh()
    return card
  }

  /** Delete a card, then reconcile. Rethrows on failure. */
  async function deleteCard(taskId: string): Promise<boolean> {
    const ok = await window.api.kanbanDeleteCard(taskId)
    // Set before refresh so the leave hook sees `delete` when the card drops out.
    // There is no bulk or archive entry point; each delete (including a loop of
    // them) records its own intent here.
    if (ok) setExitIntent(taskId, 'delete')
    await refresh()
    if (ok && snapshot.value?.cards.some((c) => c.taskId === taskId)) {
      clearExitIntent(taskId)
    }
    return ok
  }

  /** Load the board + workstreams and subscribe to both watchers (idempotent). */
  async function init(): Promise<void> {
    if (initInFlight) return initInFlight
    // Already hydrated and watched for the shown space (e.g. boot pre-warmed).
    if (hasLoaded.value && !error.value && unsubscribe && wsUnsubscribe) return

    initInFlight = (async () => {
      loadRecentWorkstreams()
      await Promise.all([
        snapshot.value ? refresh() : load(),
        loadWorkstreams(),
        loadTicketSnapshots()
      ])
      if (!unsubscribe) {
        // A hidden space's board changes are dropped: showing it reloads.
        unsubscribe = window.api.onKanbanChanged((tag) => {
          if (!isShown(tag)) return
          if (debounceTimer) clearTimeout(debounceTimer)
          debounceTimer = setTimeout(() => {
            debounceTimer = null
            void refresh()
          }, REFRESH_DEBOUNCE_MS)
        })
      }
      // The registry is small and changes rarely; refetch wholesale on each event.
      if (!wsUnsubscribe) {
        wsUnsubscribe = window.api.onWorkstreamsChanged((tag) => {
          if (isShown(tag)) void loadWorkstreams()
        })
      }
    })().finally(() => {
      initInFlight = null
    })
    return initInFlight
  }

  /**
   * Load the board and keep its watchers live without the Kanban panel —
   * for chat widgets. Never creates the board on disk (that's `initBoard`).
   * Idempotent: concurrent and repeat callers share one load; a failed load
   * is retried by the next caller.
   */
  function ensureLoaded(): Promise<void> {
    retained = true
    ensuring ??= init().then(() => {
      if (error.value) ensuring = null
    })
    return ensuring
  }

  // ── space lifecycle ───────────────────────────────────────────────────────
  // SHOWN-SPACE CACHE + PER-SPACE VIEW STATE: the board `snapshot`, workstream
  // registry, ticket snapshots and exit intents are fetched for the shown space
  // over IPC and re-fetched on show, so a hidden space drops its IPC cache on
  // leave. View state (`activeScope`, `boardFilter`, `columnSort`, selection,
  // `lastUsedWorkstream`) lives in `viewSlots` so switching spaces and coming
  // back restores the exact view; only closing a space drops its slot.
  /** Reset the shown-space IPC cache and transient UI triggers on leave. */
  function resetForProjectSwitch(): void {
    spaceEpoch += 1
    snapshot.value = null
    hasLoaded.value = false
    loading.value = false
    refreshing.value = false
    initInFlight = null
    error.value = null
    addingInColumnId.value = null
    renamingCardId.value = null
    focusedStream.value = null
    scopeDeckOpenRequested.value = false
    workstreamCreateRequested.value = false
    workstreamEditRequestedTag.value = null
    exitIntent.value = {}
    pendingMoves.clear()
    workstreamSnapshot.value = null
    recentWorkstreams.value = []
    localBoardModalPending.value = false
    importTicketModalOpen.value = false
    importTicketTargetTag.value = null
    ticketSnapshots.value = {}
    refreshingTicketTags.value = {}
    inFlightTicketRefreshes.clear()
    driftModalTag.value = null
  }

  const lifecycle = useProjectLifecycle()
  lifecycle.onSpaceLeave(() => {
    resetForProjectSwitch()
  })
  lifecycle.onSpaceShow((next) => {
    // Only re-fetch when the panel is actively subscribed (init() ran). An
    // un-instantiated board stays cold until something opens it, then loads B —
    // matching cold-start laziness.
    if (next && unsubscribe) {
      loadRecentWorkstreams()
      void Promise.all([load(), loadWorkstreams(), loadTicketSnapshots()])
    }
  })
  lifecycle.onSpaceClose((spaceId) => {
    viewSlots.drop(spaceId)
  })

  /** Drop both watcher subscriptions and any pending debounce (unless chat retains them). */
  function teardown(): void {
    if (retained) return
    if (debounceTimer) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    unsubscribe?.()
    unsubscribe = null
    wsUnsubscribe?.()
    wsUnsubscribe = null
  }

  return {
    // state
    snapshot,
    loading,
    hasLoaded,
    refreshing,
    error,
    // selection state
    selectedCardIds,
    selectedColumnId,
    selectionAnchor,
    lastSelectionMode,
    addingInColumnId,
    renamingCardId,
    announcement,
    // board + per-column view state
    activeScope,
    boardFilter,
    columnSort,
    exitIntent,
    // workstream state
    workstreamSnapshot,
    lastUsedWorkstream,
    focusedStream,
    // getters
    board,
    columns,
    columnTitle,
    allCards,
    cardsByColumn,
    visibleCardsByColumn,
    visibleCards,
    visibleCardIds,
    visibleGroupsByColumn,
    triageCards,
    liveCards,
    triageByKind,
    cardByTaskId,
    hasCardSelection,
    selectedCount,
    isCardSelected,
    selectedCards,
    // workstream getters
    workstreams,
    workstreamConfig,
    workstreamByTag,
    cardsByWorkstream,
    recentWorkstreamTags,
    activeWorkstreamTags,
    // actions
    load,
    refresh,
    initBoard,
    setUpChecks,
    moveCard,
    moveCards,
    createCard,
    updateCard,
    deleteCard,
    selectCard,
    selectColumn,
    selectAllInColumn,
    selectGroupInColumn,
    clearSelection,
    setAddingColumn,
    setRenamingCard,
    announce,
    boardFacetCount,
    boardFilterActive,
    filterBoardCards,
    isHiddenByFilter,
    setActiveScope,
    setBoardFilter,
    clearBoardFilter,
    scopeDeckOpenRequested,
    requestScopeDeckOpen,
    workstreamCreateRequested,
    workstreamEditRequestedTag,
    requestNewWorkstream,
    requestEditWorkstream,
    filterFocusPending,
    requestFilterFocus,
    localBoardModalPending,
    requestLocalBoardModal,
    importTicketModalOpen,
    importTicketTargetTag,
    requestImportTicketModal,
    closeImportTicketModal,
    ticketSnapshots,
    driftModalTag,
    ticketSnapshotFor,
    isTicketRefreshing,
    setTicketSnapshot,
    openDriftModal,
    closeDriftModal,
    loadTicketSnapshots,
    loadTicketSnapshot,
    refreshWorkstreamTicket,
    refreshAllBoundWorkstreams,
    markTicketDriftReviewed,
    unbindWorkstreamTicket,
    columnSortFor,
    isColumnSorted,
    setColumnSort,
    sortColumnCards,
    exitIntentFor,
    clearExitIntent,
    loadWorkstreams,
    setLastUsedWorkstream,
    init,
    ensureLoaded,
    teardown
  }
})
