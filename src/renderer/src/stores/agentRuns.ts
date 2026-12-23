import { defineStore } from 'pinia'
import { reactive, computed, watch, nextTick, type ComputedRef } from 'vue'
import type {
  AgentCostData,
  HandoffData,
  StreamEvent,
  StreamEventType,
  UsageSource
} from '@shared/streamEvents'
import type {
  AgentRun,
  AgentRunStatus,
  ConversationRunGroup,
  RunActivity,
  RunChurn,
  RunTokens
} from '@shared/agents/run'
import {
  MAIN_BRANCH_LABEL,
  RUN_ACTIVITY_FIELDS,
  RUN_TOKEN_FIELDS,
  isActiveRunStatus
} from '@shared/agents/run'
import { createToolTally, tallyToolEvent, type ToolTally } from '@shared/agents/runActivity'
import { errorMessage, swallowTransient } from '@shared/errorStrategy'
import { isExecutorSessionId, isExecutorStreamTerminalId } from '@shared/executors'
import { useProjectLifecycle } from '../composables/useProjectLifecycle'
import { shownSpaceId } from '../composables/spaceScope'
import type { SpaceId } from '@shared/spaces'
import { displayableModel } from '../composables/useSubagentStatus'
import { notifyError } from '../utils/notifyError'
import { useChatStore } from './chat'
import { useWorktreesStore, worktreeOwnerFolder } from './worktrees'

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

/** Debounce window for re-reading a worktree's churn after a turn or status change. */
const CHURN_DEBOUNCE_MS = 1000

/** Events that open a turn: `turn:start` on sessions, `agent:started` on one-shot runs. */
const TURN_OPENING_EVENTS: ReadonlySet<StreamEventType> = new Set(['turn:start', 'agent:started'])

/** ISO form of an epoch-ms instant, or undefined. */
function isoOf(ms: number | undefined): string | undefined {
  return ms == null ? undefined : new Date(ms).toISOString()
}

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
  const tokens: RunTokens = {}
  const activity: RunActivity = {}
  let startedAt: string | undefined
  for (const run of convRuns) {
    const model = displayableModel(run.model)
    if (model && !models.includes(model)) models.push(model)
    costUsd += run.costUsd
    // A field stays undefined until some run reports it, so "no data" isn't zero.
    for (const field of RUN_TOKEN_FIELDS) {
      const count = run[field]
      if (count != null) tokens[field] = (tokens[field] ?? 0) + count
    }
    for (const field of RUN_ACTIVITY_FIELDS) {
      const value = run[field]
      if (value != null) activity[field] = (activity[field] ?? 0) + value
    }
    if (run.startedAt && (!startedAt || run.startedAt < startedAt)) startedAt = run.startedAt
  }
  // Churn is a snapshot of the shared worktree, so the newest one wins.
  const churned = convRuns.find((r) => r.linesAdded != null)
  return {
    conversationId: current.conversationId,
    title: current.title,
    agentLabel: current.agentLabel,
    agentIcon: current.agentIcon,
    runs: convRuns,
    models,
    status: current.status,
    costUsd,
    ...tokens,
    ...activity,
    // Only the current run can have a turn or a wait open.
    busySince: current.busySince,
    waitingSince: current.waitingSince,
    diffFiles: churned?.diffFiles,
    linesAdded: churned?.linesAdded,
    linesRemoved: churned?.linesRemoved,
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
 * cost / turns / files-changed / tokens have no home in the chat or worktree
 * stores, so the panel needs its own ledger. Everything else about a run
 * (status, worktree, title) is derived live from those stores — never
 * duplicated here.
 */
interface RunMetrics extends RunTokens, RunChurn, Omit<RunActivity, 'busySince' | 'waitingSince'> {
  /** Exact model id this run used; part of the run key. */
  model: string
  agentLabel: string
  /** Icon of the agent that ran it; the conversation's icon can belong to another. */
  agentIcon?: string
  costUsd: number
  /** Who reported the usage, from `agent:usage`; decides how tokens are priced. */
  usageSource?: UsageSource
  /** Session-wide credits for brands billed in credits (Kiro), in `creditUnit`. */
  creditsUsed?: number
  creditUnit?: string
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
  /** A turn is open (it may be paused on a wait). */
  turnOpen?: boolean
  /** Epoch ms the open busy stretch began; unset while no turn runs or it waits. */
  busySinceMs?: number
  /** Epoch ms the open wait began. */
  waitingSinceMs?: number
}

/** Close the open busy stretch at `ms` into `busyMs`. */
function closeBusy(m: RunMetrics, ms: number): void {
  if (m.busySinceMs == null) return
  m.busyMs = (m.busyMs ?? 0) + Math.max(0, ms - m.busySinceMs)
  m.busySinceMs = undefined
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
        toolCalls: 0,
        toolErrors: 0,
        busyMs: 0,
        waitingMs: 0,
        startedAt: iso,
        updatedAt: iso
      }
      metrics.set(key, m)
    }
    if (agentLabel) m.agentLabel = agentLabel
    // The conversation's live agent is this run's agent (activity keys the current model).
    const activity = chatStore.agentActivity.get(convId)
    if (activity?.model === model && activity.agentIcon) m.agentIcon = activity.agentIcon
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
    if (!convId || isExecutorSessionId(convId) || chatStore.isReadOnlyFor(convId)) return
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
    // Session-wide counts from `agent:usage`, taken like cost. Brands that never
    // report a field leave it undefined.
    for (const field of RUN_TOKEN_FIELDS) {
      const count = event[field]
      if (count != null) m[field] = count
    }
    if (event.usageSource) m.usageSource = event.usageSource
    if (event.creditsUsed != null) m.creditsUsed = event.creditsUsed
    if (event.creditUnit) m.creditUnit = event.creditUnit
    trackActivity(runKey(convId, m.model), m, event)
    if (TURN_ENDING_EVENTS.has(event.type)) scheduleChurn(convId)
  }

  /**
   * Per-run tool tallies. Their call-id sets are bookkeeping, not display state,
   * so they live outside the reactive ledger; only the counts are copied in.
   */
  const toolTallies = new Map<string, ToolTally>()

  /** Tool counts and the busy clock, from one parser event (WS9-27). */
  function trackActivity(key: string, m: RunMetrics, event: StreamEvent): void {
    let tally = toolTallies.get(key)
    if (!tally) {
      // A restored run resumes counting from its persisted totals.
      tally = createToolTally()
      tally.calls = m.toolCalls ?? 0
      tally.errors = m.toolErrors ?? 0
      toolTallies.set(key, tally)
    }
    if (tallyToolEvent(tally, event)) {
      m.toolCalls = tally.calls
      m.toolErrors = tally.errors
    }
    if (TURN_OPENING_EVENTS.has(event.type) && !m.turnOpen) {
      m.turnOpen = true
      // A turn that opens on a pending question starts busy once it's answered.
      if (m.waitingSinceMs == null) m.busySinceMs = event.timestamp
    } else if (TURN_ENDING_EVENTS.has(event.type)) {
      closeBusy(m, event.timestamp)
      m.turnOpen = false
    }
  }

  /** Conversations waiting on the user → the run key the wait is charged to. */
  const openWaits = new Map<string, string>()

  /**
   * Time waiting on input follows the chat store's pending permissions, the one
   * place every approval path (native prompts and Kleron's ask_user) lands, and
   * whose resolution has no stream event of its own. A wait pauses the busy
   * clock, so busy plus waiting never exceeds wall time.
   */
  function trackWaits(ids: ReadonlySet<string>): void {
    const now = Date.now()
    for (const [convId, key] of openWaits) {
      if (ids.has(convId)) continue
      openWaits.delete(convId)
      const m = metrics.get(key)
      if (!m || m.waitingSinceMs == null) continue
      m.waitingMs = (m.waitingMs ?? 0) + Math.max(0, now - m.waitingSinceMs)
      m.waitingSinceMs = undefined
      if (m.turnOpen) m.busySinceMs = now
      // The wait ended now, so the run's activity did too.
      const iso = new Date(now).toISOString()
      if (iso > m.updatedAt) m.updatedAt = iso
    }
    for (const convId of ids) {
      if (openWaits.has(convId) || isExecutorSessionId(convId) || chatStore.isReadOnlyFor(convId)) {
        continue
      }
      const model = currentModelOf(convId) ?? ''
      const m = ensureMetrics(convId, model, '', now, true)
      openWaits.set(convId, runKey(convId, model))
      closeBusy(m, now)
      m.waitingSinceMs = now
    }
  }

  // ── Worktree churn (WS9-28) ───────────────────────────────────────────────
  //
  // Lines and files a worktree run changed, read from git on turn end and on
  // worktree status change, never polled. The ledger is the cache: a merged or
  // discarded worktree's run keeps its last numbers, and they persist with it.

  const churnTimers = new Map<string, ReturnType<typeof setTimeout>>()

  /** Re-read a conversation's worktree churn once things settle; a no-op without a worktree. */
  function scheduleChurn(convId: string, delayMs = CHURN_DEBOUNCE_MS): void {
    if (!worktreesStore.byConversationId(convId).length) return
    clearTimeout(churnTimers.get(convId))
    churnTimers.set(
      convId,
      setTimeout(() => {
        churnTimers.delete(convId)
        void refreshChurn(convId)
      }, delayMs)
    )
  }

  async function refreshChurn(convId: string): Promise<void> {
    const wt = worktreesStore.byConversationId(convId)[0]
    if (!wt) return
    // The worktree may be mid-removal or git briefly locked; the next turn retries.
    const churn = await window.api
      .worktreeChurn(wt.id, worktreeOwnerFolder(wt))
      .catch(swallowTransient(null, `worktree churn for ${wt.id}`))
    if (!churn) return
    // Charge it to the current model's run, else the conversation's newest one.
    let m = metrics.get(runKey(convId, currentModelOf(convId) ?? ''))
    if (!m) {
      for (const [key, candidate] of metrics) {
        if (parseKey(key).convId !== convId) continue
        if (!m || candidate.updatedAt > m.updatedAt) m = candidate
      }
    }
    if (!m) return
    m.diffFiles = churn.files
    m.linesAdded = churn.additions
    m.linesRemoved = churn.deletions
    // Remember the worktree, so the run still names it once it's merged or discarded.
    m.worktreeId = wt.id
    m.branch = wt.branch
  }

  /** Worktree lifecycle changes, keyed by id; also fires as worktrees hydrate on open. */
  function trackWorktreeStatus(next: Map<string, string>, prev?: Map<string, string>): void {
    for (const [id, state] of next) {
      if (prev?.get(id) === state) continue
      const wt = worktreesStore.byId(id)
      if (!wt?.conversationId) continue
      // A discard is about to remove the worktree: read it now, not after it's gone.
      scheduleChurn(wt.conversationId, wt.status === 'discarding' ? 0 : CHURN_DEBOUNCE_MS)
    }
  }

  function ingestCost(cost: AgentCostData): void {
    if (isExecutorStreamTerminalId(cost.agentId)) return
    const convId = chatStore.convIdForTerminal(cost.agentId)
    if (!convId || isExecutorSessionId(convId) || chatStore.isReadOnlyFor(convId)) return
    const m = ensureMetrics(convId, currentModelOf(convId) ?? '', '', Date.now())
    m.costUsd = cost.costUsd
  }

  function ingestHandoff(handoff: HandoffData): void {
    if (isExecutorStreamTerminalId(handoff.agentId)) return
    const convId = chatStore.convIdForTerminal(handoff.agentId)
    if (!convId || isExecutorSessionId(convId) || chatStore.isReadOnlyFor(convId)) return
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
        // The agent that ran this run first; the conversation icon is only a fallback.
        agentIcon:
          m?.agentIcon ||
          (isCurrentModel ? activity?.agentIcon : undefined) ||
          summary?.agentIcon ||
          undefined,
        title: summary?.title ?? 'Untitled',
        status: isCurrentModel ? statusForConv(convId) : 'done',
        // A live worktree binding wins; otherwise fall back to the worktree the
        // persisted run recorded (restored on open, never rehydrated).
        worktreeId: wt?.id ?? m?.worktreeId,
        branch: wt?.branch ?? m?.branch ?? MAIN_BRANCH_LABEL,
        costUsd: m?.costUsd ?? 0,
        usageSource: m?.usageSource,
        creditsUsed: m?.creditsUsed,
        creditUnit: m?.creditUnit,
        turnCount: m?.turnCount ?? 0,
        filesChanged: m?.filesChanged ?? 0,
        inputTokens: m?.inputTokens,
        outputTokens: m?.outputTokens,
        cacheReadTokens: m?.cacheReadTokens,
        cacheCreateTokens: m?.cacheCreateTokens,
        toolCalls: m?.toolCalls,
        toolErrors: m?.toolErrors,
        busyMs: m?.busyMs,
        // Codex has no approval path: a run that never waited shows "—", not 0.
        waitingMs:
          m?.usageSource === 'codex' && !m.waitingMs && m.waitingSinceMs == null
            ? undefined
            : m?.waitingMs,
        busySince: isoOf(m?.busySinceMs),
        waitingSince: isoOf(m?.waitingSinceMs),
        diffFiles: m?.diffFiles,
        linesAdded: m?.linesAdded,
        linesRemoved: m?.linesRemoved,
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
      // The ledger spans every live space (WS35-11); the panel shows the shown
      // space's runs (and the Hub's, which belong to no space).
      const home = chatStore.spaceOfConversation(run.conversationId)
      if (home && home !== shownSpaceId.value) continue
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
    toolTallies.delete(runKey(convId, model))
    if (chatStore.agentActivity.get(convId)?.model === model) {
      chatStore.agentActivity.delete(convId)
    }
    void useChatStore()
      .runConvWrite(convId, 'agent run delete', () => window.api.chatDeleteAgentRun(convId, model))
      .catch((error) =>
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
    for (const key of [...toolTallies.keys()]) {
      if (parseKey(key).convId === convId) toolTallies.delete(key)
    }
    openWaits.delete(convId)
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
    const chat = useChatStore()
    if (chat.isReadOnlyFor(run.conversationId)) return
    chat
      .runConvWrite(run.conversationId, 'agent run', () =>
        window.api.chatUpsertAgentRun({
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
          inputTokens: run.inputTokens ?? null,
          outputTokens: run.outputTokens ?? null,
          cacheReadTokens: run.cacheReadTokens ?? null,
          cacheCreateTokens: run.cacheCreateTokens ?? null,
          usageSource: run.usageSource ?? null,
          creditsUsed: run.creditsUsed ?? null,
          creditUnit: run.creditUnit ?? null,
          toolCalls: run.toolCalls ?? null,
          toolErrors: run.toolErrors ?? null,
          busyMs: run.busyMs ?? null,
          waitingMs: run.waitingMs ?? null,
          diffFiles: run.diffFiles ?? null,
          linesAdded: run.linesAdded ?? null,
          linesRemoved: run.linesRemoved ?? null,
          startedAt: run.startedAt ?? null,
          updatedAt: run.updatedAt ?? null
        })
      )
      .catch((err) => console.error('[agentRuns] persist failed:', err))
  }

  /** Flush every current run snapshot to SQLite. */
  function flushPersist(): void {
    for (const run of runs.value) persistRun(run)
  }

  /** Runs changed since the last debounced write, latest snapshot per key. */
  const dirtyRuns = new Map<string, AgentRun>()

  /** Debounced persist of the changed runs — coalesces rapid metric updates. */
  function schedulePersist(changed: readonly AgentRun[]): void {
    if (loading) return
    for (const run of changed) dirtyRuns.set(runKey(run.conversationId, run.model), run)
    if (dirtyRuns.size === 0) return
    if (persistTimer) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = null
      const batch = [...dirtyRuns.values()]
      dirtyRuns.clear()
      for (const run of batch) persistRun(run)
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
          agentIcon: row.agentIcon || undefined,
          costUsd: row.costUsd,
          turnCount: row.turnCount,
          filesChanged: row.filesChanged,
          // Null: the brand didn't report, or the run predates token columns.
          inputTokens: row.inputTokens ?? undefined,
          outputTokens: row.outputTokens ?? undefined,
          cacheReadTokens: row.cacheReadTokens ?? undefined,
          cacheCreateTokens: row.cacheCreateTokens ?? undefined,
          usageSource: row.usageSource ?? undefined,
          creditsUsed: row.creditsUsed ?? undefined,
          creditUnit: row.creditUnit ?? undefined,
          // Null: the run predates migration 017, or (waiting) the brand never asks.
          toolCalls: row.toolCalls ?? undefined,
          toolErrors: row.toolErrors ?? undefined,
          busyMs: row.busyMs ?? undefined,
          waitingMs: row.waitingMs ?? undefined,
          // Null: a main-checkout run, or one that predates migration 018.
          diffFiles: row.diffFiles ?? undefined,
          linesAdded: row.linesAdded ?? undefined,
          linesRemoved: row.linesRemoved ?? undefined,
          startedAt: row.startedAt ?? now,
          updatedAt: row.updatedAt ?? now,
          worktreeId: row.worktreeId ?? undefined,
          branch: row.branch || undefined
        })
      }

      // Saved as running, so Kleron closed in the middle of its turn. After a window reload the
      // session is still there, and an unknown answer is no reason to call it an error.
      const running = rows.filter((row) => row.status === 'running')
      for (const convId of new Set(running.map((row) => row.conversationId))) {
        const alive = await window.api.claudeStreamIsAlive(convId).catch(() => true)
        if (!alive) chatStore.recordSessionEnd(convId, 'error')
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
  let stopWaitWatch: (() => void) | null = null
  let stopWorktreeWatch: (() => void) | null = null

  /** Subscribe to the parser feed. Idempotent; call once from App.vue. */
  function init(): void {
    if (unsubs.length) return
    unsubs.push(window.api.onParserEvent(ingestEvent))
    unsubs.push(window.api.onParserCost(ingestCost))
    unsubs.push(window.api.onParserHandoff(ingestHandoff))
    // Persist whenever a run's derived snapshot changes (cost/turn/handoff/status).
    // `runs` is shared structurally — an unchanged run keeps its object and an
    // unchanged ledger its array — so a shallow watch sees every change, and the
    // runs that aren't the previous objects are exactly the ones to write.
    if (!stopWatch) {
      stopWatch = watch(runs, (next, prev) => {
        const before = new Set(prev)
        schedulePersist(next.filter((run) => !before.has(run)))
      })
    }
    if (!stopWaitWatch) {
      stopWaitWatch = watch(needsInputIds, trackWaits, { immediate: true })
    }
    if (!stopWorktreeWatch) {
      stopWorktreeWatch = watch(
        () =>
          new Map(worktreesStore.worktrees.map((w) => [w.id, `${w.status}:${w.conversationId}`])),
        trackWorktreeStatus
      )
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
    if (stopWaitWatch) {
      stopWaitWatch()
      stopWaitWatch = null
    }
    if (stopWorktreeWatch) {
      stopWorktreeWatch()
      stopWorktreeWatch = null
    }
    clearChurnTimers()
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
  }

  function clearChurnTimers(): void {
    churnTimers.forEach(clearTimeout)
    churnTimers.clear()
  }

  /**
   * Drop a closed space's run metrics. The ledger is keyed by conversation, so
   * every other live space's runs (and the Hub's) stay.
   */
  function clearSpace(spaceId: SpaceId): void {
    const convIds = new Set([...metrics.keys()].map((key) => parseKey(key).convId))
    for (const convId of convIds) {
      if (chatStore.spaceOfConversation(convId) === spaceId) dropConversation(convId)
    }
  }

  /** Drop all in-memory run metrics. */
  function clear(): void {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    clearChurnTimers()
    metrics.clear()
    toolTallies.clear()
    openWaits.clear()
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
    clear,
    clearSpace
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
// A switch keeps every space's runs; a space's close drops its own. Its open
// merges its persisted runs into the ledger.
const lifecycle = useProjectLifecycle()
lifecycle.onSpaceClose((spaceId) => {
  useAgentRunsStore().clearSpace(spaceId)
})
lifecycle.onSpaceOpen(async (project) => {
  await clearStaleTimelineKey(project.path)
  await useAgentRunsStore().loadPersisted()
})
