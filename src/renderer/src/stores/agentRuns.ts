import { defineStore } from 'pinia'
import { reactive, computed, watch, nextTick, type ComputedRef } from 'vue'
import type { AgentCostData, HandoffData, StreamEvent, StreamEventType } from '@shared/streamEvents'
import type { AgentRun, AgentRunStatus, ConversationRunGroup } from '@shared/agents/run'
import { MAIN_BRANCH_LABEL, isActiveRunStatus } from '@shared/agents/run'
import { errorMessage } from '@shared/errorStrategy'
import { isExecutorSessionId, isExecutorStreamTerminalId } from '@shared/executors'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { displayableModel } from '../composables/useSubagentStatus'
import { notifyError } from '../utils/notifyError'
import { useChatStore } from './chat'
import { useWorktreesStore } from './worktrees'

const STREAM_PREFIX = 'stream:'

/** Debounce window for flushing changed run snapshots to SQLite. */
const PERSIST_DEBOUNCE_MS = 1500

/** Events that end a turn or run; they stamp an exact activity time. */
const TURN_ENDING_EVENTS: ReadonlySet<StreamEventType> = new Set([
  'turn:end',
  'turn:waiting',
  'agent:complete',
  'agent:error'
])

/** An ISO timestamp truncated to the whole second (`YYYY-MM-DDTHH:mm:ss`). */
function secondOf(iso: string): string {
  return iso.slice(0, 19)
}

/** Whether two run snapshots match field for field (every field is a primitive). */
function sameRun(a: AgentRun, b: AgentRun): boolean {
  const keys = Object.keys(b) as Array<keyof AgentRun>
  return keys.length === Object.keys(a).length && keys.every((k) => a[k] === b[k])
}

/** Whether two lists hold the same objects in the same order. */
function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i])
}

/** Whether two groups match field for field; list fields compare item by item. */
function sameGroup(a: ConversationRunGroup, b: ConversationRunGroup): boolean {
  const keys = Object.keys(b) as Array<keyof ConversationRunGroup>
  return (
    keys.length === Object.keys(a).length &&
    keys.every((k) => {
      const x = a[k]
      const y = b[k]
      return Array.isArray(x) && Array.isArray(y) ? sameItems<unknown>(x, y) : x === y
    })
  )
}

/** Fold one conversation's runs (newest first) into its panel row (D2). */
function groupOf(convRuns: AgentRun[]): ConversationRunGroup {
  // Only the conversation's current model can be live, so there is at most one.
  const current = convRuns.find((r) => isActiveRunStatus(r.status)) ?? convRuns[0]
  const models: string[] = []
  let costUsd = 0
  let startedAt: string | undefined
  for (const run of convRuns) {
    const model = displayableModel(run.model)
    if (model && !models.includes(model)) models.push(model)
    costUsd += run.costUsd
    if (run.startedAt && (!startedAt || run.startedAt < startedAt)) startedAt = run.startedAt
  }
  return {
    conversationId: current.conversationId,
    title: current.title,
    agentLabel: current.agentLabel,
    agentIcon: current.agentIcon,
    runs: convRuns,
    models,
    status: current.status,
    costUsd,
    startedAt,
    // Runs arrive newest first, so the first run carries the latest activity.
    updatedAt: convRuns[0].updatedAt,
    worktreeId: current.worktreeId,
    branch: current.branch === MAIN_BRANCH_LABEL ? undefined : current.branch
  }
}

/**
 * Mutable metrics accumulated from the stream parser feed for a single run,
 * keyed by conversation id. This is the ONE piece of run state agentRuns owns:
 * cost / turns / files-changed have no home in the chat or worktree stores, so
 * the panel needs its own ledger. Everything else about a run (status, worktree,
 * title) is derived live from those stores — never duplicated here.
 */
interface RunMetrics {
  /** Exact model id this run used; part of the run key. */
  model: string
  agentLabel: string
  costUsd: number
  turnCount: number
  filesChanged: number
  startedAt: string
  updatedAt: string
  /**
   * Worktree id / branch carried over from a persisted run, used as a fallback
   * when no live worktree binding exists for the conversation (e.g. a run
   * restored on project open whose worktree was never rehydrated). A live
   * worktree binding always takes precedence in the `runs` join.
   */
  worktreeId?: string
  branch?: string
}

/**
 * Run-centric store backing the Agents panel (Workstream C). A "run" is one
 * agent's work inside one conversation; its identity is the conversation id and
 * its worktree is a *property*, not a separate section (D-PANEL).
 *
 * The store derives the run list by joining three reactive sources:
 *  - its own metrics ledger (cost/turns/files), fed by the parser IPC feed;
 *  - the chat store's per-conversation session status (`getSessionStatus`);
 *  - the worktrees store's `byConversationId` (worktree id + branch).
 *
 * It owns its OWN parser subscriptions rather than piggy-backing on
 * `stdoutParser`, so the run feed is self-contained. Each `onParser*` call
 * registers an independent ipcRenderer listener.
 */
export const useAgentRunsStore = defineStore('agentRuns', () => {
  const chatStore = useChatStore()
  const worktreesStore = useWorktreesStore()

  /** Per-run metrics ingested from the parser feed, keyed by `convId::model`. */
  const metrics = reactive(new Map<string, RunMetrics>())

  /** Separator joining conversation id + model into a run key. */
  const KEY_SEP = '::'
  function runKey(convId: string, model: string): string {
    return `${convId}${KEY_SEP}${model}`
  }
  function parseKey(key: string): { convId: string; model: string } {
    const i = key.indexOf(KEY_SEP)
    if (i === -1) return { convId: key, model: '' }
    return { convId: key.slice(0, i), model: key.slice(i + KEY_SEP.length) }
  }

  /** The conversation's current model, per the chat store's agent activity. */
  function currentModelOf(convId: string): string | undefined {
    return chatStore.agentActivity.get(convId)?.model
  }

  /**
   * Get-or-create the metrics ledger for a (conversation, model) run; stamps
   * activity time. A model switch produces a new key, so the previous model's
   * run is frozen and a fresh one accumulates.
   *
   * Activity time advances at most once per second, so a burst of streamed
   * events doesn't hand the live run card a new object on every chunk (WS25-17).
   * `exact` stamps the precise time regardless: pass it for events that end a
   * turn, so a finished run's duration is not cut short.
   */
  function ensureMetrics(
    convId: string,
    model: string,
    agentLabel: string,
    tsMs: number,
    exact = false
  ): RunMetrics {
    const key = runKey(convId, model)
    const iso = new Date(tsMs).toISOString()
    let m = metrics.get(key)
    if (!m) {
      m = {
        model,
        agentLabel,
        costUsd: 0,
        turnCount: 0,
        filesChanged: 0,
        startedAt: iso,
        updatedAt: iso
      }
      metrics.set(key, m)
    }
    if (agentLabel) m.agentLabel = agentLabel
    if (exact ? iso > m.updatedAt : secondOf(iso) > secondOf(m.updatedAt)) m.updatedAt = iso
    return m
  }

  // ── Parser-feed ingestion (own subscriptions; see store doc) ──────────────

  /**
   * Every parser event is a "this agent is/was running" signal — so any event
   * materializes a run. The owning conversation is resolved through the chat
   * store's terminal→conversation map, which covers ALL brands: stream
   * (`stream:{convId}`), one-shot, and ollama terminals (the prior `stream:`-only
   * check dropped every non-Claude agent). The run's model is the conversation's
   * current model.
   */
  function ingestEvent(event: StreamEvent): void {
    // Executor sessions are not Agents-panel conversations.
    if (isExecutorStreamTerminalId(event.agentId)) return
    const convId = chatStore.convIdForTerminal(event.agentId)
    if (!convId || isExecutorSessionId(convId)) return
    const m = ensureMetrics(
      convId,
      currentModelOf(convId) ?? '',
      event.agentLabel ?? '',
      event.timestamp,
      TURN_ENDING_EVENTS.has(event.type)
    )
    // Prefer the CLI's authoritative turn count; fall back to counting turn:end.
    if (event.turnCount != null) m.turnCount = event.turnCount
    else if (event.type === 'turn:end') m.turnCount += 1
    if (event.costUsd != null) m.costUsd = event.costUsd
  }

  function ingestCost(cost: AgentCostData): void {
    if (isExecutorStreamTerminalId(cost.agentId)) return
    const convId = chatStore.convIdForTerminal(cost.agentId)
    if (!convId || isExecutorSessionId(convId)) return
    const m = ensureMetrics(convId, currentModelOf(convId) ?? '', '', Date.now())
    m.costUsd = cost.costUsd
  }

  function ingestHandoff(handoff: HandoffData): void {
    if (isExecutorStreamTerminalId(handoff.agentId)) return
    const convId = chatStore.convIdForTerminal(handoff.agentId)
    if (!convId || isExecutorSessionId(convId)) return
    const m = ensureMetrics(
      convId,
      currentModelOf(convId) ?? '',
      handoff.agentLabel,
      handoff.completedAt,
      true
    )
    m.filesChanged = handoff.filesChanged.length
    m.costUsd = handoff.cost.costUsd
  }

  /** Map the chat store's session status onto the run lifecycle. */
  function statusForConv(convId: string): AgentRunStatus {
    switch (chatStore.getSessionStatus(convId)) {
      case 'streaming':
        return 'running'
      case 'idle':
        return 'idle'
      case 'error':
        return 'error'
      case 'timed-out':
        return 'timed-out'
      case 'closed':
        return 'done'
      default:
        // No live session and no recorded end — it ran earlier this session or
        // is a rehydrated worktree binding. Treat as a completed run.
        return 'done'
    }
  }

  // ── Derived run list ──────────────────────────────────────────────────────

  /**
   * All runs, newest activity first. A run is one (conversation, model) pair.
   * The run set is the union of: every metrics entry (parser-fed runs), the
   * active run per conversation from the chat store's agent activity (covers
   * brands with no parser feed, e.g. ollama, and the just-started current model),
   * and a fallback run for any worktree-owning conversation with no other run
   * (so a rehydrated worktree still surfaces — its worktree is a property of the
   * run, never an orphaned section). Only the run matching a conversation's
   * *current* model can be live; superseded-model runs are always 'done'.
   */
  //
  // Structural sharing: every streamed event recomputes this list, so a run whose
  // fields are unchanged keeps its previous object, and an unchanged list keeps
  // its previous array. Vue then skips patching every card but the live one.
  const runs = computed<AgentRun[]>((prev) => {
    const prevByKey = new Map(prev?.map((r) => [runKey(r.conversationId, r.model), r]))
    const keys = new Set<string>(metrics.keys())
    for (const [convId, act] of chatStore.agentActivity) {
      keys.add(runKey(convId, act.model))
    }
    const convsWithRun = new Set<string>()
    for (const key of keys) convsWithRun.add(parseKey(key).convId)
    for (const w of worktreesStore.worktrees) {
      if (w.conversationId && !convsWithRun.has(w.conversationId)) {
        keys.add(runKey(w.conversationId, ''))
      }
    }

    const summaries = new Map(chatStore.conversations.map((c) => [c.id, c]))
    const result: AgentRun[] = []
    for (const key of keys) {
      const { convId, model } = parseKey(key)
      const m = metrics.get(key)
      const wt = worktreesStore.byConversationId(convId)[0]
      const summary = summaries.get(convId)
      const activity = chatStore.agentActivity.get(convId)
      // Live status only for the conversation's current model; once the user
      // switches away, the prior model's run is frozen as 'done'.
      const isCurrentModel = activity ? activity.model === model : false
      const run: AgentRun = {
        conversationId: convId,
        terminalId: `${STREAM_PREFIX}${convId}`,
        model,
        agentLabel: m?.agentLabel || activity?.agentLabel || wt?.agentLabel || '',
        agentIcon: summary?.agentIcon ?? activity?.agentIcon,
        title: summary?.title ?? 'Untitled',
        status: isCurrentModel ? statusForConv(convId) : 'done',
        // A live worktree binding wins; otherwise fall back to the worktree the
        // persisted run recorded (restored on open, never rehydrated).
        worktreeId: wt?.id ?? m?.worktreeId,
        branch: wt?.branch ?? m?.branch ?? MAIN_BRANCH_LABEL,
        costUsd: m?.costUsd ?? 0,
        turnCount: m?.turnCount ?? 0,
        filesChanged: m?.filesChanged ?? 0,
        startedAt: m?.startedAt,
        updatedAt: m?.updatedAt
      }
      const previous = prevByKey.get(key)
      result.push(previous && sameRun(previous, run) ? previous : run)
    }
    result.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    return prev && sameItems(prev, result) ? prev : result
  })

  /** A filtered view of `source` that keeps its previous array while the picks are unchanged. */
  function sharedFilter<T>(
    source: () => readonly T[],
    keep: (item: T) => boolean
  ): ComputedRef<T[]> {
    return computed<T[]>((prev) => {
      const next = source().filter(keep)
      return prev && sameItems(prev, next) ? prev : next
    })
  }

  /**
   * One row per conversation (D2), newest activity first. Built from `runs`,
   * which is already newest first, so each conversation's first run fixes its
   * position. Shared structurally like `runs`: an unchanged group keeps its
   * object and an unchanged list keeps its array.
   */
  const conversationGroups = computed<ConversationRunGroup[]>((prev) => {
    const prevById = new Map(prev?.map((g) => [g.conversationId, g]))
    const byConv = new Map<string, AgentRun[]>()
    for (const run of runs.value) {
      const list = byConv.get(run.conversationId)
      if (list) list.push(run)
      else byConv.set(run.conversationId, [run])
    }
    const result: ConversationRunGroup[] = []
    for (const [convId, convRuns] of byConv) {
      const group = groupOf(convRuns)
      const previous = prevById.get(convId)
      result.push(previous && sameGroup(previous, group) ? previous : group)
    }
    return prev && sameItems(prev, result) ? prev : result
  })

  const needsInputIds = computed(() => new Set(chatStore.conversationsNeedingInput))

  // Panel sections (D8). They are disjoint: a conversation waiting on the user
  // shows only under Needs input, whatever its run status.
  const needsInputGroups = sharedFilter(
    () => conversationGroups.value,
    (g) => needsInputIds.value.has(g.conversationId)
  )
  const runningGroups = sharedFilter(
    () => conversationGroups.value,
    (g) => g.status === 'running' && !needsInputIds.value.has(g.conversationId)
  )
  const idleGroups = sharedFilter(
    () => conversationGroups.value,
    (g) => g.status === 'idle' && !needsInputIds.value.has(g.conversationId)
  )
  const historyGroups = sharedFilter(
    () => conversationGroups.value,
    (g) => !isActiveRunStatus(g.status) && !needsInputIds.value.has(g.conversationId)
  )

  /**
   * The run owning a conversation, if any — the bridge for sidebar badges (C6).
   * A conversation may have several runs (one per model used); prefer the live
   * one, else the most recent (runs are newest-first).
   */
  function byConversationId(convId: string): AgentRun | undefined {
    const forConv = runs.value.filter((r) => r.conversationId === convId)
    return forConv.find((r) => isActiveRunStatus(r.status)) ?? forConv[0]
  }

  // ── Deletion ──────────────────────────────────────────────────────────────

  /**
   * Delete a single run (one conversation + model) from the panel and SQLite.
   * The conversation and its chat messages are left intact — a run is a record
   * *about* a conversation, not the conversation. If the deleted run is the
   * conversation's current agent, its activity entry is forgotten too so the run
   * doesn't immediately re-derive (the next turn repopulates it).
   */
  function deleteRun(convId: string, model: string): void {
    metrics.delete(runKey(convId, model))
    if (chatStore.agentActivity.get(convId)?.model === model) {
      chatStore.agentActivity.delete(convId)
    }
    void window.api.chatDeleteAgentRun(convId, model).catch((error) =>
      notifyError({
        title: "Couldn't delete the agent run record",
        error,
        description: `${errorMessage(error)}. It's gone from the panel but may come back when the project reloads.`
      })
    )
  }

  /** Delete every run for a conversation — its whole panel row (D2). */
  function deleteConversationRuns(convId: string): void {
    const models = runs.value.filter((r) => r.conversationId === convId).map((r) => r.model)
    for (const model of models) deleteRun(convId, model)
  }

  /** Delete every conversation in the History section, with all its runs. */
  function clearHistory(): void {
    const convIds = historyGroups.value.map((g) => g.conversationId)
    for (const convId of convIds) deleteConversationRuns(convId)
  }

  /**
   * Prune all in-memory run metrics for a conversation. Called when the
   * conversation itself is deleted (its persisted runs cascade-delete in SQLite
   * via the FK) so the panel updates live instead of leaving a ghost run until
   * the next project open.
   */
  function dropConversation(convId: string): void {
    for (const key of [...metrics.keys()]) {
      if (parseKey(key).convId === convId) metrics.delete(key)
    }
  }

  // ── SQLite persistence (C2) ───────────────────────────────────────────────
  //
  // The metrics ledger is otherwise wiped on restart. We persist each run's
  // derived snapshot to the M3 conversation DB (keyed by conversationId) when it
  // changes, and reload persisted runs into the ledger on project open so the
  // panel shows history immediately — without any live parser feed.

  let persistTimer: ReturnType<typeof setTimeout> | null = null
  let stopWatch: (() => void) | null = null

  /** Whether load-on-open is in flight — suppresses the persist watcher so a
   *  freshly-loaded ledger doesn't immediately re-persist what it just read. */
  let loading = false

  /** Persist a single run's snapshot to SQLite (fire-and-forget). */
  function persistRun(run: AgentRun): void {
    window.api
      .chatUpsertAgentRun({
        conversationId: run.conversationId,
        model: run.model,
        agentLabel: run.agentLabel,
        agentIcon: run.agentIcon ?? null,
        worktreeId: run.worktreeId ?? null,
        branch: run.branch,
        status: run.status,
        costUsd: run.costUsd,
        turnCount: run.turnCount,
        filesChanged: run.filesChanged,
        startedAt: run.startedAt ?? null,
        updatedAt: run.updatedAt ?? null
      })
      .catch((err) => console.error('[agentRuns] persist failed:', err))
  }

  /** Flush every current run snapshot to SQLite. */
  function flushPersist(): void {
    for (const run of runs.value) persistRun(run)
  }

  /** Debounced persist of all current runs — coalesces rapid metric updates. */
  function schedulePersist(): void {
    if (loading) return
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = null
      flushPersist()
    }, PERSIST_DEBOUNCE_MS)
  }

  /**
   * Load persisted runs back into the metrics ledger. Each row seeds a
   * RunMetrics entry so the conversation surfaces in `runs` immediately; its
   * status re-derives via `statusForConv` (no live session ⇒ 'done', which is
   * correct for a restored run). Worktree id/branch are carried as fallbacks.
   */
  async function loadPersisted(): Promise<void> {
    loading = true
    try {
      const rows = await window.api.chatListAgentRuns()
      for (const row of rows) {
        const now = new Date().toISOString()
        metrics.set(runKey(row.conversationId, row.model), {
          model: row.model,
          agentLabel: row.agentLabel,
          costUsd: row.costUsd,
          turnCount: row.turnCount,
          filesChanged: row.filesChanged,
          startedAt: row.startedAt ?? now,
          updatedAt: row.updatedAt ?? now,
          worktreeId: row.worktreeId ?? undefined,
          branch: row.branch || undefined
        })
      }
    } catch (err) {
      console.error('[agentRuns] load failed:', err)
    } finally {
      // The `runs` watcher fires post-flush (after this synchronous block), so
      // hold the suppression flag until the next tick — otherwise the load would
      // trigger an immediate write-back of the rows it just read.
      await nextTick()
      loading = false
    }
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  let unsubs: Array<() => void> = []

  /** Subscribe to the parser feed. Idempotent; call once from App.vue. */
  function init(): void {
    if (unsubs.length) return
    unsubs.push(window.api.onParserEvent(ingestEvent))
    unsubs.push(window.api.onParserCost(ingestCost))
    unsubs.push(window.api.onParserHandoff(ingestHandoff))
    // Persist whenever a run's derived snapshot changes (cost/turn/handoff/status).
    if (!stopWatch) {
      stopWatch = watch(runs, () => schedulePersist(), { deep: true })
    }
  }

  /** Tear down parser subscriptions. */
  function destroy(): void {
    unsubs.forEach((u) => u())
    unsubs = []
    if (stopWatch) {
      stopWatch()
      stopWatch = null
    }
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
  }

  /** Drop all in-memory run metrics (e.g. on project close). */
  function clear(): void {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    metrics.clear()
  }

  return {
    runs,
    byConversationId,
    // per-conversation groups (D2, D8)
    conversationGroups,
    needsInputGroups,
    runningGroups,
    idleGroups,
    historyGroups,
    // deletion
    deleteRun,
    deleteConversationRuns,
    clearHistory,
    dropConversation,
    // ingestion (exposed for tests / explicit wiring)
    ingestEvent,
    ingestCost,
    ingestHandoff,
    // persistence (exposed for tests / explicit wiring)
    loadPersisted,
    flushPersist,
    init,
    destroy,
    clear
  }
})

/**
 * Convert a project path to the legacy electron-store key the retired Timeline
 * persisted history under. Run history now lives in SQLite (D-PERSIST); this is
 * kept only to *clear* stale pre-cutover data on first launch so upgrading users
 * don't carry dead data forever. Best-effort, never throws on garbage.
 */
async function clearStaleTimelineKey(projectPath: string): Promise<void> {
  const key = `timeline_${projectPath.replace(/[\\/.]/g, '_')}`
  try {
    const existing = await window.api.storeGet(key)
    if (existing != null) await window.api.storeSet(key, null)
  } catch {
    // Legacy/corrupted data — ignore. Nothing to read or migrate.
  }
}

// Project lifecycle: clear in-memory metrics on close; load persisted runs on open.
const lifecycle = useProjectLifecycle()
lifecycle.onProjectClose(() => {
  useAgentRunsStore().clear()
})
lifecycle.onProjectOpen(async (project) => {
  await clearStaleTimelineKey(project.path)
  await useAgentRunsStore().loadPersisted()
})
