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

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i])
}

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

/** Fold one conversation's runs (newest first) into its panel row. */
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
 * Mutable metrics fed by the stream parser, keyed by conversation id: the only run state this
 * store owns, since cost, turns, files and tokens have no home in the chat or worktree stores.
 * Status, worktree and title are derived live, never copied here.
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
   * Worktree id and branch from a persisted run, a fallback when the conversation has no live
   * worktree binding (for example a run restored on open whose worktree was never rehydrated). A
   * live binding always wins in the `runs` join.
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

function closeBusy(m: RunMetrics, ms: number): void {
  if (m.busySinceMs == null) return
  m.busyMs = (m.busyMs ?? 0) + Math.max(0, ms - m.busySinceMs)
  m.busySinceMs = undefined
}

/**
 * A run is one agent's work inside one conversation, identified by its conversation id, with its
 * worktree as a property. It joins its own metrics ledger, the chat session status and the
 * worktrees store, and subscribes to the parser feed independently of stdoutParser.
 */
export const useAgentRunsStore = defineStore('agentRuns', () => {
  const chatStore = useChatStore()
  const worktreesStore = useWorktreesStore()

  /** Per-run metrics ingested from the parser feed, keyed by `convId::model`. */
  const metrics = reactive(new Map<string, RunMetrics>())

  const KEY_SEP = '::'
  function runKey(convId: string, model: string): string {
    return `${convId}${KEY_SEP}${model}`
  }
  function parseKey(key: string): { convId: string; model: string } {
    const i = key.indexOf(KEY_SEP)
    if (i === -1) return { convId: key, model: '' }
    return { convId: key.slice(0, i), model: key.slice(i + KEY_SEP.length) }
  }

  function currentModelOf(convId: string): string | undefined {
    return chatStore.agentActivity.get(convId)?.model
  }

  /**
   * Get-or-create a run's ledger. A model switch makes a new key, so the old run freezes. Activity
   * time moves at most once a second, so streamed bursts don't rebuild the live card. `exact`
   * stamps the precise time for turn-ending events, so a finished run's duration isn't cut short.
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

  /** The last turn count each terminal's session reported, for brands that report one. */
  const turnsSeen = new Map<string, { count: number; startedAt?: number }>()

  /**
   * A session counts from zero, but its chat goes on across sessions, so only the growth adds up.
   * With nothing to compare to, as after a window reload, a run's next report is one new turn.
   */
  function newTurns(event: StreamEvent, count: number, runTurns: number): number {
    const last = turnsSeen.get(event.agentId)
    turnsSeen.set(event.agentId, { count, startedAt: event.sessionStartedAt ?? last?.startedAt })
    if (!last) return runTurns ? Math.min(count, 1) : count
    const sameSession = (event.sessionStartedAt ?? last.startedAt) === last.startedAt
    return sameSession ? Math.max(0, count - last.count) : count
  }

  /** The turns the user started in a chat, across its sessions and models. */
  function turnsFor(convId: string): number {
    let turns = 0
    for (const [key, m] of metrics) if (parseKey(key).convId === convId) turns += m.turnCount
    return turns
  }

  /**
   * Any parser event means this agent is or was running, so it materializes a run. The
   * conversation is resolved through the chat store's terminal map, which covers every brand:
   * stream, one-shot and ollama terminals. The run's model is the conversation's current model.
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
    if (event.type === 'agent:started') turnsSeen.delete(event.agentId)
    if (event.turnCount != null) m.turnCount += newTurns(event, event.turnCount, m.turnCount)
    else if (event.type === 'turn:end' && !event.answeredNothing && !turnsSeen.has(event.agentId))
      m.turnCount += 1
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

  /** Tool counts and the busy clock, from one parser event. */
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
   * Waiting on input follows the chat store's pending permissions, where every approval path lands
   * (native prompts and Kleron's ask_user). Their resolution has no stream event of its own. A
   * wait pauses the busy clock, so busy plus waiting never exceeds wall time.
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

  // Lines and files a worktree run changed, read from git on turn end and on worktree status
  // change, never polled. The ledger is the cache: a merged or discarded worktree's run keeps its
  // last numbers, and they persist with it.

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

  /**
   * A run is one (conversation, model) pair, newest activity first. It joins the metrics entries,
   * each conversation's active agent (brands with no parser feed, e.g. ollama) and a fallback run
   * for a worktree-owning conversation. Only the current model can be live; the rest are 'done'.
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
   * One row per conversation, newest activity first. Built from `runs`, which is already newest
   * first, so each conversation's first run fixes its position. Shared structurally like `runs`:
   * an unchanged group keeps its object and an unchanged list keeps its array.
   */
  const conversationGroups = computed<ConversationRunGroup[]>((prev) => {
    const prevById = new Map(prev?.map((g) => [g.conversationId, g]))
    const byConv = new Map<string, AgentRun[]>()
    for (const run of runs.value) {
      // The ledger spans every live space; the panel shows the shown space's runs, and the Hub's,
      // which belong to no space.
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

  // Panel sections are disjoint: a conversation waiting on the user shows only under Needs input,
  // whatever its run status.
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
   * The run owning a conversation, if any, the bridge for sidebar badges. A conversation may have
   * several runs (one per model used); prefer the live one, else the most recent (runs are
   * newest-first).
   */
  function byConversationId(convId: string): AgentRun | undefined {
    const forConv = runs.value.filter((r) => r.conversationId === convId)
    return forConv.find((r) => isActiveRunStatus(r.status)) ?? forConv[0]
  }

  /**
   * Delete one run from the panel and SQLite; the conversation and its messages stay. If it is the
   * conversation's current agent, its activity entry goes too, so it doesn't re-derive at once;
   * the next turn repopulates it.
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

  function deleteConversationRuns(convId: string): void {
    const models = runs.value.filter((r) => r.conversationId === convId).map((r) => r.model)
    for (const model of models) deleteRun(convId, model)
  }

  function clearHistory(): void {
    const convIds = historyGroups.value.map((g) => g.conversationId)
    for (const convId of convIds) deleteConversationRuns(convId)
  }

  /**
   * Prune a conversation's in-memory run metrics when it is deleted. Its persisted runs
   * cascade-delete in SQLite via the FK; this keeps the panel from showing a ghost run until the
   * next project open.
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

  // The metrics ledger is wiped on restart. Each run's derived snapshot is persisted to the
  // conversation DB (keyed by conversationId) when it changes, and reloaded into the ledger on
  // project open so the panel shows history without a live parser feed.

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

  /** Runs changed since the last debounced write, latest snapshot per key. */
  const dirtyRuns = new Map<string, AgentRun>()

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
   * Each persisted row seeds a RunMetrics entry so its conversation shows in `runs` at once.
   * Status re-derives via `statusForConv`: no live session means 'done', correct for a restored
   * run. Worktree id and branch are fallbacks.
   */
  async function loadPersisted(): Promise<void> {
    loading = true
    try {
      const rows = await window.api.chatListAgentRuns()
      for (const row of rows) {
        const now = new Date().toISOString()
        const key = runKey(row.conversationId, row.model)
        // A space can open with a turn already running in it; its live entry is ahead of the row.
        const live = metrics.get(key)
        if (live?.turnOpen || live?.waitingSinceMs != null) continue
        metrics.set(key, {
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

  let unsubs: Array<() => void> = []
  let stopWaitWatch: (() => void) | null = null
  let stopWorktreeWatch: (() => void) | null = null

  /** Subscribe to the parser feed. Idempotent; call once from App.vue. */
  function init(): void {
    if (unsubs.length) return
    unsubs.push(window.api.onParserEvent(ingestEvent))
    unsubs.push(window.api.onParserCost(ingestCost))
    unsubs.push(window.api.onParserHandoff(ingestHandoff))
    // Persist whenever a run's snapshot changes. `runs` is shared structurally, so a shallow watch
    // sees every change, and the runs that aren't the previous objects are exactly the ones to
    // write.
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

  return {
    runs,
    byConversationId,
    turnsFor,
    conversationGroups,
    needsInputGroups,
    runningGroups,
    idleGroups,
    historyGroups,
    deleteRun,
    deleteConversationRuns,
    clearHistory,
    dropConversation,
    loadPersisted,
    init,
    destroy,
    clearSpace
  }
})

/**
 * Converts a project path to the legacy electron-store key the retired Timeline used. Only clears
 * stale pre-cutover data on first launch; run history lives in SQLite. Best-effort, never throws
 * on garbage.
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

// A switch keeps every space's runs; a space's close drops its own, and its open merges its
// persisted runs into the ledger.
const lifecycle = useProjectLifecycle()
lifecycle.onSpaceClose((spaceId) => {
  useAgentRunsStore().clearSpace(spaceId)
})
lifecycle.onSpaceOpen(async (project) => {
  await clearStaleTimelineKey(project.path)
  await useAgentRunsStore().loadPersisted()
})
