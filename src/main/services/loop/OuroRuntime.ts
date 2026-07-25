// =============================================================================
// OuroRuntime — graph interpreter / outer loop controller (LM-09).
// =============================================================================
// Walks a LoopGraph: Task → executor registry, Guard → GuardEngine (LM-10),
// Branch (route on verdict), LoopBack (counter + until), BoardSource (LM-20
// kanban column iterator). Persists every tick via LoopRunService (LM-04),
// emits loop:run-event, enforces hard caps, and kills via AbortSignal. Async
// cloud executors return pending handles — this runtime polls rather than
// blocking.
//
// Pattern lifted from http-agentic/loop.ts (maxIterations + AbortSignal),
// raised to graph level.
// =============================================================================

import { ulid } from 'ulid'
import type {
  BoardSourceNode,
  BranchNode,
  CheckpointDecision,
  CheckpointDecisionInput,
  ExecHandle,
  ExecStatus,
  Executor,
  GuardAction,
  GuardNode,
  HumanNode,
  IterationRecord,
  JudgeVerdict,
  LoopBackNode,
  LoopGraph,
  LoopNode,
  LoopRun,
  LoopRunEvent,
  LoopRunEventType,
  NotifyNode,
  Predicate,
  RunState,
  TaskNode
} from '../../../shared/loop'
import { ALL_CHECKPOINT_DECISIONS } from '../../../shared/loop'
import { createGuardEngine, predicateTripped, type GuardEngine } from './GuardEngine'
import type { LoopRunService } from './LoopRunService'
import type { ExecutorRegistry } from './executors/ExecutorRegistry'

export { predicateTripped }

/** Graph lookup — production uses LoopGraphService; tests inject a Map. */
export interface LoopGraphReader {
  read(id: string): LoopGraph
}

/**
 * Minimal kanban surface for BoardSource (LM-20). Production wires
 * {@link KanbanService}; tests inject an in-memory fake.
 */
export interface BoardCardSnapshot {
  taskId: string
  title: string
  status: string
  body: string
  workstream?: string
  workstreamId?: string
}

export interface BoardKanbanPort {
  listCards(filter?: { status?: string; workstream?: string }): BoardCardSnapshot[]
  moveCard(taskId: string, status: string, order?: number): BoardCardSnapshot
  getCard(taskId: string): BoardCardSnapshot | null
}

export interface OuroRuntimeDeps {
  runs: LoopRunService
  graphs: LoopGraphReader
  executors: ExecutorRegistry
  /** Push live-run events (defaults to a no-op; production wires emitLoopRunEvent). */
  emit?: (event: LoopRunEvent) => void
  /** Kanban board for BoardSource nodes (LM-20). */
  kanban?: BoardKanbanPort
  /**
   * Progress sink (LM-20). Mirrors MCP `kleron_report_progress` — one-line notes
   * as each card advances through stages.
   */
  onProgress?: (message: string) => void
  /** Poll backoff while awaiting-remote (ms). */
  pollIntervalMs?: number
  /** Injectable clock for wall-clock budget + tests. */
  now?: () => number
  /** Injectable sleep (tests can no-op / advance). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
  mintId?: () => string
  /** Optional pre-built guard engine (tests inject fakes). */
  guardEngine?: GuardEngine
}

/** Context carried across node visits within a single run. */
interface RunContext {
  lastOutput?: string
  lastSummary?: string
  lastExitCode?: number
  lastFilesChanged?: string[]
  lastVerdict?: JudgeVerdict | GuardAction | string
  lastTokensUsed?: number
  lastCostUsd?: number
  /** Explicit tests-pass flag for GuardEngine `testsPass` predicates. */
  testsPass?: boolean
  /** Lint error count for GuardEngine `lintErrors` predicates. */
  lintErrorCount?: number
  /** Last escalate target from a triggered guard (LM-10). */
  escalateToExecutorId?: string
  /** In-flight async handle while status is awaiting-remote. */
  pendingHandle?: ExecHandle
  /** Iteration row id for the pending remote visit (resume completes it). */
  pendingIterationId?: string
  /** BoardSource: true after the source column has been snapshotted. */
  boardQueueLoaded?: boolean
  /** BoardSource: remaining taskIds to start (FIFO). */
  boardQueue?: string[]
  /** BoardSource: card currently moving through stages. */
  boardActiveTaskId?: string
  /** BoardSource: index into stageStatuses for the next/current move. */
  boardStageIndex?: number
  /** BoardSource: active card snapshot for Task executor context. */
  boardCard?: BoardCardSnapshot
}

interface ActiveRun {
  abort: AbortController
  ctx: RunContext
  /** Prevents overlapping start/resume pumps for the same run. */
  pumping: boolean
}

const DEFAULT_POLL_INTERVAL_MS = 250
const DEFAULT_MAX_ITERATIONS = 10

export class OuroRuntime {
  private readonly runs: LoopRunService
  private readonly graphs: LoopGraphReader
  private readonly executors: ExecutorRegistry
  private readonly guards: GuardEngine
  private readonly emitFn: (event: LoopRunEvent) => void
  private readonly kanban: BoardKanbanPort | null
  private readonly onProgress: ((message: string) => void) | null
  private readonly pollIntervalMs: number
  private readonly now: () => number
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>
  private readonly mintId: () => string
  private readonly active = new Map<string, ActiveRun>()

  constructor(deps: OuroRuntimeDeps) {
    this.runs = deps.runs
    this.graphs = deps.graphs
    this.executors = deps.executors
    this.emitFn = deps.emit ?? (() => undefined)
    this.kanban = deps.kanban ?? null
    this.onProgress = deps.onProgress ?? null
    this.pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.now = deps.now ?? Date.now
    this.sleep = deps.sleep ?? defaultSleep
    this.mintId = deps.mintId ?? (() => ulid())
    this.guards =
      deps.guardEngine ??
      createGuardEngine({
        executors: deps.executors,
        now: this.now,
        sleep: (ms, signal) => this.sleep(ms, signal ?? new AbortController().signal)
      })
  }

  /**
   * Drive a run that is already `running` (or crash-recover `awaiting-remote`).
   * Call after `LoopRunService.start` / `resume`. Resolves when the run reaches
   * a terminal or paused status.
   */
  async drive(runId: string): Promise<LoopRun> {
    const existing = this.active.get(runId)
    if (existing?.pumping) {
      // Another pump is already walking this run.
      return this.runs.read(runId)
    }

    const abort = existing?.abort ?? new AbortController()
    const ctx = existing?.ctx ?? {}
    const slot: ActiveRun = { abort, ctx, pumping: true }
    this.active.set(runId, slot)

    try {
      await this.pump(runId, slot)
    } finally {
      slot.pumping = false
      const run = this.runs.get(runId)
      if (
        !run ||
        run.state.status === 'done' ||
        run.state.status === 'failed' ||
        run.state.status === 'killed'
      ) {
        this.active.delete(runId)
      }
    }
    return this.runs.read(runId)
  }

  /** Abort the in-flight pump and mark the run killed. Idempotent. */
  async kill(runId: string, reason = 'killed'): Promise<LoopRun> {
    const slot = this.active.get(runId)
    if (slot) {
      if (!slot.abort.signal.aborted) slot.abort.abort()
      if (slot.ctx.pendingHandle) {
        try {
          const executor = this.executors.tryResolve(slot.ctx.pendingHandle.executorId)
          await executor?.cancel(slot.ctx.pendingHandle)
        } catch {
          // Best-effort cancel — kill still proceeds.
        }
      }
    }

    const current = this.runs.get(runId)
    if (!current) {
      this.active.delete(runId)
      throw new Error(`No loop run found with id "${runId}".`)
    }
    if (current.state.status === 'killed') {
      this.active.delete(runId)
      return current
    }
    if (
      current.state.status === 'running' ||
      current.state.status === 'paused' ||
      current.state.status === 'awaiting-remote' ||
      current.state.status === 'idle'
    ) {
      const killed = this.runs.kill(runId)
      this.emitFromRun('run-killed', killed, reason)
      this.active.delete(runId)
      return killed
    }

    // Already done/failed — leave as-is.
    this.active.delete(runId)
    return current
  }

  /** Soft pause — the pump exits on the next status check. */
  pause(runId: string, reason?: string): LoopRun {
    const run = this.runs.pause(runId, reason)
    this.emitFromRun('run-paused', run, reason)
    return run
  }

  /**
   * Soft resume (non-checkpoint). Rejects when the run is parked at a
   * HumanNode / paused Guard / alarm Notify — those require {@link decide}.
   */
  async resume(runId: string): Promise<LoopRun> {
    const run = this.runs.read(runId)
    if (run.state.status === 'paused' && this.isAtCheckpoint(run)) {
      throw new Error(
        `Run "${runId}" is paused at a checkpoint. Use decide() with approve / reject / edit-and-continue.`
      )
    }
    const resumed = this.runs.resume(runId)
    this.emitFromRun('run-resumed', resumed)
    return this.drive(runId)
  }

  /**
   * LM-11 — apply a human checkpoint decision, advance past the gate, and
   * resume the pump. Persisted pause cursor (status / activeNode / pauseReason)
   * is enough to restore after an app restart; in-memory ctx is rebuilt here.
   */
  async decide(runId: string, input: CheckpointDecisionInput): Promise<LoopRun> {
    const decision = normalizeDecision(input.decision)
    if (decision === 'edit-and-continue' && input.editedText === undefined) {
      throw new Error('edit-and-continue requires editedText.')
    }

    const run = this.runs.read(runId)
    if (run.state.status !== 'paused') {
      throw new Error(
        `Cannot decide checkpoint on run "${runId}" from status "${run.state.status}".`
      )
    }
    const nodeId = run.state.activeNodeId
    if (!nodeId) {
      throw new Error(`Cannot decide checkpoint on run "${runId}" with no active node.`)
    }

    const graph = this.graphs.read(run.graphId)
    const nodes = indexNodes(graph)
    const node = nodes.get(nodeId)
    if (!node || !isCheckpointNode(node)) {
      throw new Error(
        `Run "${runId}" is not paused at a checkpoint gate (active node "${nodeId}").`
      )
    }

    if (node.kind === 'human') {
      const allowed = node.decisions?.length ? node.decisions : ALL_CHECKPOINT_DECISIONS
      if (!allowed.includes(decision)) {
        throw new Error(`Decision "${decision}" is not allowed on human node "${node.id}".`)
      }
    }

    const slot = this.ensureActive(runId)
    slot.ctx.lastVerdict = decision
    if (decision === 'edit-and-continue') {
      slot.ctx.lastOutput = input.editedText
    }

    const note = input.note?.trim()
    const gateIter = [...this.runs.listIterations(runId)].reverse().find((i) => i.nodeId === nodeId)
    if (gateIter) {
      this.completeIteration(gateIter, {
        status: gateIter.status === 'running' ? 'done' : gateIter.status,
        verdict: decision,
        reason: note || `checkpoint:${decision}`,
        summary:
          decision === 'edit-and-continue'
            ? `edit-and-continue (${(input.editedText ?? '').length} chars)`
            : decision,
        ...(decision === 'edit-and-continue' && input.editedText !== undefined
          ? { output: input.editedText }
          : {})
      })
    }

    const nextId = resolveCheckpointNext(graph, nodeId, decision)

    const resumed = this.runs.resume(runId)
    this.emitFromRun('run-resumed', resumed, `checkpoint:${decision}`)

    if (!nextId) {
      if (decision === 'reject') {
        return this.finish(runId, 'failed', note || 'rejected at checkpoint')
      }
      return this.finish(runId, 'done', note || `checkpoint:${decision}`)
    }

    this.persistState(
      runId,
      { activeNodeId: nextId, status: 'running', pauseReason: undefined },
      'state-updated'
    )
    return this.drive(runId)
  }

  /** True when the paused cursor sits on a human / guard / alarm gate. */
  isAtCheckpoint(run: LoopRun): boolean {
    const nodeId = run.state.activeNodeId
    if (!nodeId || run.state.status !== 'paused') return false
    try {
      const graph = this.graphs.read(run.graphId)
      const node = indexNodes(graph).get(nodeId)
      return !!node && isCheckpointNode(node)
    } catch {
      return false
    }
  }

  private ensureActive(runId: string): ActiveRun {
    const existing = this.active.get(runId)
    if (existing) return existing
    const slot: ActiveRun = {
      abort: new AbortController(),
      ctx: {},
      pumping: false
    }
    this.active.set(runId, slot)
    return slot
  }

  // ── Pump ───────────────────────────────────────────────────────────────────

  private async pump(runId: string, slot: ActiveRun): Promise<void> {
    const graph = this.graphs.read(this.runs.read(runId).graphId)
    const nodes = indexNodes(graph)
    const outbound = indexOutbound(graph)

    // Resolve entry if the cursor is empty.
    let run = this.runs.read(runId)
    if (!run.state.activeNodeId) {
      const entry = resolveEntry(graph, nodes)
      run = this.persistState(runId, { activeNodeId: entry }, 'state-updated')
    }

    // Safety: bound the number of node visits per drive() so a buggy graph
    // cannot spin forever even if caps are misconfigured.
    const visitBudget =
      Math.max(graph.defaults.maxIterations ?? DEFAULT_MAX_ITERATIONS, 1) * 32 + 32

    for (let visit = 0; visit < visitBudget; visit++) {
      if (slot.abort.signal.aborted) {
        await this.kill(runId, 'aborted')
        return
      }

      run = this.runs.read(runId)
      if (isTerminal(run.state.status) || run.state.status === 'paused') return

      // Hard caps (iteration / token / cost / wall-clock).
      const capReason = checkHardCaps(run, graph, this.now)
      if (capReason) {
        this.finish(runId, 'done', capReason)
        return
      }

      // Resume an in-flight remote poll without re-entering the Task node.
      if (run.state.status === 'awaiting-remote' && run.state.pendingExecHandleId) {
        const cont = await this.pollPending(runId, slot, graph)
        if (!cont) return
        continue
      }

      if (run.state.status !== 'running') return

      const nodeId = run.state.activeNodeId
      if (!nodeId) {
        this.finish(runId, 'failed', 'No active node to execute')
        return
      }
      const node = nodes.get(nodeId)
      if (!node) {
        this.finish(runId, 'failed', `Unknown node "${nodeId}"`)
        return
      }

      const nextId = await this.visitNode(runId, slot, graph, node, outbound.get(nodeId) ?? [])
      if (nextId === undefined) {
        // Parked (awaiting-remote) → continue so the next tick polls.
        // Paused / killed / failed → exit the pump.
        const latest = this.runs.read(runId)
        if (latest.state.status === 'awaiting-remote') continue
        return
      }

      if (nextId === null) {
        this.finish(runId, 'done')
        return
      }

      this.persistState(runId, { activeNodeId: nextId, status: 'running' }, 'state-updated')
    }

    this.finish(runId, 'failed', 'Visit budget exhausted (possible graph cycle without LoopBack)')
  }

  /**
   * Execute one node. Returns:
   *  - string — next node id
   *  - null — run complete (no next)
   *  - undefined — pump should exit or re-check (paused / awaiting / killed)
   */
  private async visitNode(
    runId: string,
    slot: ActiveRun,
    graph: LoopGraph,
    node: LoopNode,
    outs: string[]
  ): Promise<string | null | undefined> {
    const run = this.runs.read(runId)
    const iteration = run.state.iteration
    const record = this.beginIteration(runId, node, iteration)
    this.emitFromRun('node-entered', this.runs.read(runId), undefined, record)

    try {
      switch (node.kind) {
        case 'task':
          return await this.visitTask(runId, slot, graph, node, record, outs)
        case 'guard':
          return await this.visitGuard(runId, slot, graph, node, record, outs)
        case 'branch':
          return this.visitBranch(runId, node, record, outs)
        case 'loop-back':
          return this.visitLoopBack(runId, graph, node, record, outs)
        case 'human':
          return this.visitHuman(runId, node, record)
        case 'notify':
          return this.visitNotify(runId, node, record, outs)
        case 'board-source':
          return this.visitBoardSource(runId, slot, node, record, outs)
        default: {
          const _exhaustive: never = node
          return this.failNode(
            runId,
            record,
            `Unsupported node kind: ${(_exhaustive as LoopNode).kind}`
          )
        }
      }
    } catch (err) {
      if (slot.abort.signal.aborted) {
        await this.kill(runId, 'aborted')
        return undefined
      }
      const message = err instanceof Error ? err.message : String(err)
      this.completeIteration(record, {
        status: 'failed',
        error: message
      })
      this.finish(runId, 'failed', message)
      return undefined
    }
  }

  // ── Node visitors ──────────────────────────────────────────────────────────

  private async visitTask(
    runId: string,
    slot: ActiveRun,
    graph: LoopGraph,
    node: TaskNode,
    record: IterationRecord,
    outs: string[]
  ): Promise<string | null | undefined> {
    const executorId = (node.executorId || graph.defaults.executorId || '').trim()
    if (!executorId) {
      return this.failNode(runId, record, `Task node "${node.id}" has no executorId`)
    }
    const executor = this.executors.resolve(executorId)
    record.executorId = executorId
    this.runs.upsertIteration(record)

    const handle = await executor.dispatch({
      runId,
      nodeId: node.id,
      iteration: record.iteration,
      prompt: node.prompt,
      agentId: node.agentId,
      effort: node.effort,
      context: {
        lastOutput: slot.ctx.lastOutput,
        lastVerdict: slot.ctx.lastVerdict,
        ...(slot.ctx.lastOutput ? { priorOutput: slot.ctx.lastOutput } : {}),
        ...(slot.ctx.boardCard
          ? {
              boardCard: slot.ctx.boardCard,
              input: formatBoardCardInput(slot.ctx.boardCard)
            }
          : {})
      },
      signal: slot.abort.signal
    })

    return this.settleHandle(runId, slot, executor, handle, record, outs)
  }

  private async settleHandle(
    runId: string,
    slot: ActiveRun,
    executor: Executor,
    handle: ExecHandle,
    record: IterationRecord,
    outs: string[]
  ): Promise<string | null | undefined> {
    const status = await executor.poll(handle)

    if (status.status === 'pending' || status.status === 'running') {
      // Async / cloud — park and poll.
      slot.ctx.pendingHandle = handle
      slot.ctx.pendingIterationId = record.id
      this.completeIteration(record, { status: 'awaiting-remote' })
      this.persistState(
        runId,
        {
          status: 'awaiting-remote',
          pendingExecHandleId: handle.id,
          activeNodeId: record.nodeId
        },
        'state-updated'
      )
      return undefined
    }

    return this.applyExecStatus(runId, slot, status, record, outs)
  }

  private async pollPending(runId: string, slot: ActiveRun, graph: LoopGraph): Promise<boolean> {
    const run = this.runs.read(runId)
    const handleId = run.state.pendingExecHandleId
    if (!handleId) {
      this.finish(runId, 'failed', 'awaiting-remote without pendingExecHandleId')
      return false
    }

    // Recover handle from slot, or reconstruct a minimal one from persisted id.
    let handle = slot.ctx.pendingHandle
    if (!handle || handle.id !== handleId) {
      // Best-effort: executor id may be on the open iteration row.
      const iterations = this.runs.listIterations(runId)
      const open =
        iterations.find((i) => i.id === slot.ctx.pendingIterationId) ??
        iterations.find(
          (i) => i.status === 'awaiting-remote' && i.nodeId === run.state.activeNodeId
        )
      const executorId = open?.executorId
      if (!executorId) {
        this.finish(
          runId,
          'failed',
          `Cannot resume pending handle "${handleId}" (missing executorId)`
        )
        return false
      }
      handle = { id: handleId, executorId }
      slot.ctx.pendingHandle = handle
      slot.ctx.pendingIterationId = open?.id
    }

    const executor = this.executors.resolve(handle.executorId)
    const record =
      (slot.ctx.pendingIterationId
        ? this.runs.listIterations(runId).find((i) => i.id === slot.ctx.pendingIterationId)
        : undefined) ??
      this.beginIteration(
        runId,
        indexNodes(graph).get(run.state.activeNodeId!)!,
        run.state.iteration,
        handle.executorId
      )

    while (!slot.abort.signal.aborted) {
      const status = await executor.poll(handle)
      if (status.status === 'pending' || status.status === 'running') {
        // Stay awaiting-remote; sleep then poll again.
        this.persistState(
          runId,
          { status: 'awaiting-remote', pendingExecHandleId: handle.id },
          'state-updated'
        )
        try {
          await this.sleep(this.pollIntervalMs, slot.abort.signal)
        } catch {
          await this.kill(runId, 'aborted')
          return false
        }
        // Re-check pause / kill from outside.
        const latest = this.runs.read(runId)
        if (latest.state.status === 'paused') return false
        if (isTerminal(latest.state.status)) return false
        continue
      }

      const outs = indexOutbound(graph).get(record.nodeId) ?? []
      const next = this.applyExecStatus(runId, slot, status, record, outs)
      slot.ctx.pendingHandle = undefined
      slot.ctx.pendingIterationId = undefined

      if (next === undefined) return false
      if (next === null) {
        this.finish(runId, 'done')
        return false
      }
      this.persistState(
        runId,
        { activeNodeId: next, status: 'running', pendingExecHandleId: undefined },
        'state-updated'
      )
      return true
    }

    await this.kill(runId, 'aborted')
    return false
  }

  private applyExecStatus(
    runId: string,
    slot: ActiveRun,
    status: ExecStatus,
    record: IterationRecord,
    outs: string[]
  ): string | null | undefined {
    if (status.status === 'cancelled') {
      this.completeIteration(record, {
        status: 'cancelled',
        error: status.error ?? 'cancelled'
      })
      return undefined
    }
    if (status.status === 'failed') {
      this.completeIteration(record, {
        status: 'failed',
        output: status.output,
        summary: status.summary,
        tokensUsed: status.tokensUsed,
        costUsd: status.costUsd,
        exitCode: status.exitCode,
        filesChanged: status.filesChanged,
        error: status.error ?? 'executor failed'
      })
      this.addBudget(runId, status.tokensUsed, status.costUsd)
      this.finish(runId, 'failed', status.error ?? 'executor failed')
      return undefined
    }

    // done
    slot.ctx.lastOutput = status.output
    slot.ctx.lastSummary = status.summary
    slot.ctx.lastExitCode = status.exitCode
    slot.ctx.lastFilesChanged = status.filesChanged
    slot.ctx.lastTokensUsed = status.tokensUsed
    slot.ctx.lastCostUsd = status.costUsd

    this.completeIteration(record, {
      status: 'done',
      output: status.output,
      summary: status.summary,
      tokensUsed: status.tokensUsed,
      costUsd: status.costUsd,
      exitCode: status.exitCode,
      filesChanged: status.filesChanged
    })
    this.addBudget(runId, status.tokensUsed, status.costUsd)
    this.emitFromRun('node-exited', this.runs.read(runId), undefined, record)
    return firstOut(outs)
  }

  private async visitGuard(
    runId: string,
    slot: ActiveRun,
    graph: LoopGraph,
    node: GuardNode,
    record: IterationRecord,
    outs: string[]
  ): Promise<string | null | undefined> {
    const run = this.runs.read(runId)
    const result = await this.guards.evaluate({
      runId,
      nodeId: node.id,
      iteration: run.state.iteration,
      guard: node.guard,
      run,
      ctx: {
        lastOutput: slot.ctx.lastOutput,
        lastSummary: slot.ctx.lastSummary,
        lastExitCode: slot.ctx.lastExitCode,
        lastFilesChanged: slot.ctx.lastFilesChanged,
        testsPass: slot.ctx.testsPass,
        lintErrorCount: slot.ctx.lintErrorCount
      },
      judgeModel: graph.defaults.judgeModel,
      signal: slot.abort.signal
    })

    this.addBudget(runId, result.tokensUsed, result.costUsd)

    const verdict = result.judgeVerdict ?? result.action
    slot.ctx.lastVerdict = verdict
    if (result.escalateToExecutorId) {
      slot.ctx.escalateToExecutorId = result.escalateToExecutorId
    }

    this.completeIteration(record, {
      status: 'done',
      verdict,
      reason: result.reason,
      ...(result.output !== undefined ? { output: result.output } : {}),
      ...(result.tokensUsed !== undefined ? { tokensUsed: result.tokensUsed } : {}),
      ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
      ...(result.judgeVerdict || result.trippedPredicate
        ? { summary: result.reason.slice(0, 240) }
        : {})
    })
    this.emitFromRun(
      'node-exited',
      this.runs.read(runId),
      result.triggered ? result.reason : undefined,
      record
    )

    if (result.action === 'pause' || result.action === 'alarm') {
      this.pause(runId, result.reason)
      return undefined
    }
    // continue | notify | escalate — walk forward; BranchNode routes on verdict.
    return firstOut(outs)
  }

  private visitBranch(
    runId: string,
    node: BranchNode,
    record: IterationRecord,
    outs: string[]
  ): string | null | undefined {
    const slot = this.active.get(runId)
    const verdict = slot?.ctx.lastVerdict
    const routed =
      (verdict && node.routes[verdict]) || node.defaultTargetId || firstOut(outs) || null

    this.completeIteration(record, {
      status: 'done',
      verdict: typeof verdict === 'string' ? (verdict as JudgeVerdict) : undefined,
      reason: verdict ? `routed on "${verdict}"` : 'default route',
      summary: routed ? `→ ${routed}` : 'no route'
    })
    this.emitFromRun('node-exited', this.runs.read(runId), undefined, record)
    return routed
  }

  private visitLoopBack(
    runId: string,
    graph: LoopGraph,
    node: LoopBackNode,
    record: IterationRecord,
    outs: string[]
  ): string | null | undefined {
    const run = this.runs.read(runId)
    const nextIteration = run.state.iteration + 1
    const graphCap = graph.defaults.maxIterations ?? DEFAULT_MAX_ITERATIONS
    const nodeCap = node.maxIterations
    const effectiveCap = nodeCap !== undefined ? Math.min(nodeCap, graphCap) : graphCap

    // Persist the counter first so caps / until see the post-fire value.
    this.persistState(runId, { iteration: nextIteration }, 'state-updated')
    const after = this.runs.read(runId)
    const slot = this.active.get(runId)
    const ctx = slot?.ctx ?? {}

    const untilList = normalizePredicates(node.until)
    const untilHit = untilList.find((p) =>
      predicateTripped(p, after.state, ctx, this.now, after.startedAt)
    )
    const capHit = nextIteration >= effectiveCap

    if (capHit || untilHit) {
      const reason = capHit
        ? `max iterations reached (${effectiveCap})`
        : `loop-back until condition met (${untilHit!.kind})`
      this.completeIteration(record, {
        status: 'done',
        reason,
        summary: `iteration ${nextIteration} — stop`
      })
      this.emitFromRun('node-exited', this.runs.read(runId), reason, record)
      // Prefer an explicit exit edge when present; otherwise end the run.
      const exit = outs.find((id) => id !== node.targetNodeId)
      if (exit) return exit
      this.finish(runId, 'done', reason)
      return undefined
    }

    this.completeIteration(record, {
      status: 'done',
      reason: `loop → ${node.targetNodeId}`,
      summary: `iteration ${nextIteration}`
    })
    this.emitFromRun('node-exited', this.runs.read(runId), undefined, record)
    return node.targetNodeId
  }

  private visitHuman(runId: string, node: HumanNode, record: IterationRecord): undefined {
    const reason = node.prompt?.trim() || 'awaiting human checkpoint'
    this.completeIteration(record, {
      status: 'done',
      reason,
      summary: 'paused for human'
    })
    this.emitFromRun('node-exited', this.runs.read(runId), reason, record)
    this.pause(runId, reason)
    return undefined
  }

  private visitNotify(
    runId: string,
    node: NotifyNode,
    record: IterationRecord,
    outs: string[]
  ): string | null | undefined {
    this.completeIteration(record, {
      status: 'done',
      summary: node.message,
      reason: `notify:${node.channel}`
    })
    this.emitFromRun('node-exited', this.runs.read(runId), node.message, record)
    if (node.channel === 'alarm') {
      this.pause(runId, node.message)
      return undefined
    }
    return firstOut(outs)
  }

  /**
   * Iterate cards from a kanban column and advance them through `stageStatuses`
   * as the loop returns here (LM-20). Each visit picks the next stage for the
   * active card (or the next card when stages are exhausted), moves it, reports
   * progress, and continues downstream so Task/Guard nodes can work the card.
   */
  private visitBoardSource(
    runId: string,
    slot: ActiveRun,
    node: BoardSourceNode,
    record: IterationRecord,
    outs: string[]
  ): string | null | undefined {
    if (!this.kanban) {
      return this.failNode(
        runId,
        record,
        'BoardSource requires KanbanService (not wired into OuroRuntime)'
      )
    }

    const sourceStatus = node.sourceStatus?.trim()
    if (!sourceStatus) {
      return this.failNode(runId, record, `BoardSource node "${node.id}" has no sourceStatus`)
    }

    if (!slot.ctx.boardQueueLoaded) {
      const filter = {
        status: sourceStatus,
        ...(node.workstream?.trim() ? { workstream: node.workstream.trim() } : {})
      }
      const cards = this.kanban.listCards(filter)
      slot.ctx.boardQueue = cards.map((c) => c.taskId)
      slot.ctx.boardQueueLoaded = true
    }

    const stages = (node.stageStatuses ?? []).map((s) => s.trim()).filter(Boolean)

    let taskId = slot.ctx.boardActiveTaskId
    let stageIndex = slot.ctx.boardStageIndex ?? 0

    if (!taskId) {
      const nextId = slot.ctx.boardQueue?.shift()
      if (!nextId) {
        const summary = 'board source exhausted — no more cards'
        this.completeIteration(record, { status: 'done', summary, reason: summary })
        this.emitFromRun('node-exited', this.runs.read(runId), summary, record)
        this.finish(runId, 'done', summary)
        return undefined
      }
      taskId = nextId
      stageIndex = 0
      slot.ctx.boardActiveTaskId = taskId
      slot.ctx.boardStageIndex = stageIndex
    }

    let card = this.kanban.getCard(taskId)
    if (!card) {
      return this.failNode(runId, record, `BoardSource: card "${taskId}" not found`)
    }

    let progressMsg: string
    if (stages.length > 0) {
      const targetStatus = stages[stageIndex]
      if (!targetStatus) {
        return this.failNode(
          runId,
          record,
          `BoardSource: invalid stage index ${stageIndex} for node "${node.id}"`
        )
      }
      try {
        if (card.status !== targetStatus) {
          card = this.kanban.moveCard(taskId, targetStatus)
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        return this.failNode(runId, record, `BoardSource move failed: ${message}`)
      }
      progressMsg = `Board: ${card.title} → ${targetStatus} (stage ${stageIndex + 1}/${stages.length})`
    } else {
      progressMsg = `Board: processing ${card.title}`
    }

    slot.ctx.boardCard = card
    this.onProgress?.(progressMsg)

    // Advance cursor for the next BoardSource visit (after LoopBack).
    if (stages.length === 0 || stageIndex + 1 >= stages.length) {
      slot.ctx.boardActiveTaskId = undefined
      slot.ctx.boardStageIndex = undefined
    } else {
      slot.ctx.boardStageIndex = stageIndex + 1
    }

    this.completeIteration(record, {
      status: 'done',
      summary: progressMsg,
      reason: progressMsg,
      ...(card.body.trim() ? { output: card.body } : {})
    })
    this.emitFromRun('node-exited', this.runs.read(runId), progressMsg, record)

    const next = firstOut(outs)
    if (next === null) {
      this.finish(runId, 'done', progressMsg)
      return undefined
    }
    return next
  }

  // ── Iteration + state helpers ──────────────────────────────────────────────

  private beginIteration(
    runId: string,
    node: LoopNode,
    iteration: number,
    executorId?: string
  ): IterationRecord {
    const record: IterationRecord = {
      id: this.mintId(),
      runId,
      iteration,
      nodeId: node.id,
      nodeKind: node.kind,
      startedAt: new Date(this.now()).toISOString(),
      status: 'running',
      ...(executorId ? { executorId } : {})
    }
    this.runs.upsertIteration(record)
    this.emitFromRun('iteration-updated', this.runs.read(runId), undefined, record)
    return record
  }

  private completeIteration(
    record: IterationRecord,
    patch: Partial<IterationRecord>
  ): IterationRecord {
    const done: IterationRecord = {
      ...record,
      ...patch,
      endedAt: new Date(this.now()).toISOString()
    }
    this.runs.upsertIteration(done)
    this.emitFromRun('iteration-updated', this.runs.read(record.runId), undefined, done)
    return done
  }

  private failNode(runId: string, record: IterationRecord, message: string): undefined {
    this.completeIteration(record, { status: 'failed', error: message })
    this.finish(runId, 'failed', message)
    return undefined
  }

  private addBudget(runId: string, tokens?: number, costUsd?: number): void {
    if (!tokens && !costUsd) return
    const run = this.runs.read(runId)
    this.persistState(
      runId,
      {
        budgetSpent: {
          tokens: run.state.budgetSpent.tokens + (tokens ?? 0),
          costUsd: run.state.budgetSpent.costUsd + (costUsd ?? 0),
          wallClockMs: wallClockMs(run, this.now)
        }
      },
      'state-updated'
    )
  }

  private persistState(
    runId: string,
    patch: Parameters<LoopRunService['saveState']>[1],
    type: LoopRunEventType
  ): LoopRun {
    // Refresh wall-clock on every persist when a start time exists.
    const run = this.runs.read(runId)
    const withClock =
      run.startedAt && !patch.budgetSpent
        ? {
            ...patch,
            budgetSpent: {
              ...run.state.budgetSpent,
              wallClockMs: wallClockMs(run, this.now)
            }
          }
        : patch.budgetSpent
          ? {
              ...patch,
              budgetSpent: {
                ...patch.budgetSpent,
                wallClockMs: patch.budgetSpent.wallClockMs ?? wallClockMs(run, this.now)
              }
            }
          : patch

    const updated = this.runs.saveState(runId, withClock)
    this.emitFromRun(type, updated)
    return updated
  }

  /**
   * Persist an out-of-band failure (e.g. a crashed `drive()` pump) and emit
   * `run-failed` so the renderer never shows a stuck `running` run. No-op on
   * runs that are already terminal.
   */
  failRun(runId: string, reason: string): LoopRun {
    const slot = this.active.get(runId)
    if (slot && !slot.abort.signal.aborted) slot.abort.abort()
    return this.finish(runId, 'failed', reason)
  }

  private finish(runId: string, status: 'done' | 'failed', reason?: string): LoopRun {
    const current = this.runs.get(runId)
    if (!current || isTerminal(current.state.status)) {
      this.active.delete(runId)
      return current ?? this.runs.read(runId)
    }
    const updated = this.runs.saveState(runId, {
      status,
      pendingExecHandleId: undefined,
      ...(status === 'failed' && reason ? { error: reason } : { error: undefined })
    })
    this.emitFromRun(status === 'done' ? 'run-done' : 'run-failed', updated, reason)
    this.active.delete(runId)
    return updated
  }

  private emitFromRun(
    type: LoopRunEventType,
    run: LoopRun,
    reason?: string,
    iteration?: IterationRecord
  ): void {
    this.emitFn({
      type,
      runId: run.id,
      graphId: run.graphId,
      state: run.state,
      at: new Date(this.now()).toISOString(),
      ...(reason ? { reason } : {}),
      ...(iteration ? { iteration } : {})
    })
  }
}

// ── Graph helpers ────────────────────────────────────────────────────────────

function indexNodes(graph: LoopGraph): Map<string, LoopNode> {
  return new Map(graph.nodes.map((n) => [n.id, n]))
}

function indexOutbound(graph: LoopGraph): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const edge of graph.edges) {
    const list = map.get(edge.source) ?? []
    list.push(edge.target)
    map.set(edge.source, list)
  }
  return map
}

function resolveEntry(graph: LoopGraph, nodes: Map<string, LoopNode>): string {
  if (graph.entryNodeId && nodes.has(graph.entryNodeId)) return graph.entryNodeId
  const inbound = new Set(graph.edges.map((e) => e.target))
  const roots = graph.nodes.filter((n) => !inbound.has(n.id))
  if (roots.length === 1) return roots[0].id
  if (roots.length > 1) return roots[0].id
  if (graph.nodes[0]) return graph.nodes[0].id
  throw new Error(`Graph "${graph.id}" has no nodes`)
}

function firstOut(outs: string[]): string | null {
  return outs[0] ?? null
}

function isTerminal(status: RunState['status']): boolean {
  return status === 'done' || status === 'failed' || status === 'killed'
}

function isCheckpointNode(node: LoopNode): boolean {
  if (node.kind === 'human' || node.kind === 'guard') return true
  return node.kind === 'notify' && node.channel === 'alarm'
}

function normalizeDecision(value: string): CheckpointDecision {
  if (value === 'approve' || value === 'reject' || value === 'edit-and-continue') {
    return value
  }
  throw new Error(
    `Invalid checkpoint decision "${value}". Expected approve | reject | edit-and-continue.`
  )
}

/** Prefer an edge labeled with the decision; else the first outbound target. */
function resolveCheckpointNext(
  graph: LoopGraph,
  nodeId: string,
  decision: CheckpointDecision
): string | null {
  const labeled = graph.edges.find((e) => e.source === nodeId && e.label === decision)?.target
  if (labeled) return labeled
  return firstOut(indexOutbound(graph).get(nodeId) ?? [])
}

function normalizePredicates(until?: Predicate | Predicate[]): Predicate[] {
  if (!until) return []
  return Array.isArray(until) ? until : [until]
}

function wallClockMs(run: LoopRun, now: () => number): number {
  if (!run.startedAt) return run.state.budgetSpent.wallClockMs
  const started = Date.parse(run.startedAt)
  if (Number.isNaN(started)) return run.state.budgetSpent.wallClockMs
  return Math.max(0, now() - started)
}

function checkHardCaps(run: LoopRun, graph: LoopGraph, now: () => number): string | null {
  const d = graph.defaults
  const maxIter = d.maxIterations ?? DEFAULT_MAX_ITERATIONS
  // Graph-level iteration ceiling (LoopBack also enforces; this catches
  // runaway graphs that never hit a LoopBack).
  if (run.state.iteration >= maxIter && run.state.activeNodeId) {
    // Only trip as a hard cap when we have already completed maxIter loops
    // and are about to continue — LoopBack handles the clean stop. Here we
    // guard the case where iteration was advanced past the cap externally.
    if (run.state.iteration > maxIter) {
      return `max iterations exceeded (${maxIter})`
    }
  }
  if (d.tokenBudget && d.tokenBudget > 0 && run.state.budgetSpent.tokens >= d.tokenBudget) {
    return `token budget exhausted (${d.tokenBudget})`
  }
  if (d.costBudgetUsd && d.costBudgetUsd > 0 && run.state.budgetSpent.costUsd >= d.costBudgetUsd) {
    return `cost budget exhausted ($${d.costBudgetUsd})`
  }
  if (d.wallClockMs && d.wallClockMs > 0 && wallClockMs(run, now) >= d.wallClockMs) {
    return `wall-clock budget exhausted (${d.wallClockMs}ms)`
  }
  return null
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('aborted'))
      return
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new Error('aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Format the active board card for Task executor `context.input` (LM-20). */
function formatBoardCardInput(card: BoardCardSnapshot): string {
  const id = card.workstreamId?.trim() || card.taskId
  const parts = [`Kanban card ${id}: ${card.title}`, `Status: ${card.status}`]
  if (card.workstream?.trim()) parts.push(`Workstream: ${card.workstream.trim()}`)
  if (card.body.trim()) parts.push(`Body:\n${card.body.trim()}`)
  return parts.join('\n')
}

/** Test / production helper. */
export function createOuroRuntime(deps: OuroRuntimeDeps): OuroRuntime {
  return new OuroRuntime(deps)
}
