/**
 * Background-task registry for one Claude stream: run_in_background Bash calls and spawned
 * subagents, from `system/task_*` lines. It decides parked vs done at result time: a running task
 * makes the turn `turn:waiting`. Subagent messages are routed onto their task.
 */
import type {
  BackgroundTask,
  StreamEvent,
  StreamEventType,
  SubagentStep
} from '../../../shared/streamEvents'
import { SYNTHETIC_MODEL } from './contextWindow'

const MAX_ENDED_TASKS = 100

const STOPPED = { status: 'failed', cancelled: 'running' } satisfies Partial<BackgroundTask>

type MakeEvent = (
  type: StreamEventType,
  message: string,
  extra?: Partial<StreamEvent>
) => StreamEvent

function setCapped<V>(map: Map<string, V>, key: string, value: V): void {
  map.set(key, value)
  if (map.size > MAX_ENDED_TASKS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

export class BackgroundTaskTracker {
  /**
   * In-flight background tasks by CLI `task_id`, removed at a terminal status. Not reset on
   * `system/init`: a background task outlives the turn that spawned it, and the CLI resumes the
   * conversation on completion. A non-empty map at result means parked, not finished.
   */
  readonly running = new Map<string, BackgroundTask>()
  /**
   * Task ids known to be spawned agents, kept apart from `running` because `task_updated` deletes
   * the running entry on its terminal patch, before `task_notification` arrives. Cleared with the
   * task at `task_notification`.
   */
  private readonly subagentTaskIds = new Set<string>()
  /**
   * Tasks whose terminal `task_updated` already removed them from `running`, parked until
   * `task_notification` arrives so its `agent:task-done` keeps the real label and subagent prompt.
   * Capped; a task that never gets a notification is evicted.
   */
  private readonly endedTasks = new Map<string, BackgroundTask>()
  /**
   * The `tool_use_id` of the call that first spawned each subagent, kept after the task ends. A
   * subagent resumed with SendMessage reuses its `task_id` under a new call id, but its messages
   * stay tagged with the original spawning id, so routing keeps that one. Capped like `endedTasks`.
   */
  private readonly spawnToolUseIds = new Map<string, string>()
  /**
   * Rows `routeSubagentStep` emitted for a child message whose spawning call is not in `running`.
   * Nothing registers or finishes them, so `system/background_tasks_changed` clears them once the
   * CLI stops listing them. Capped like `endedTasks`.
   */
  private readonly unregisteredRows = new Map<string, BackgroundTask>()

  /** Registered tasks on the CLI's last list of live background work, less any it paused. */
  private readonly listed = new Set<string>()

  constructor(
    private readonly makeEvent: MakeEvent,
    private readonly debug: boolean,
    /** Cursor shares this parser, and its session has no request that stops one task. */
    private readonly stoppable: boolean
  ) {}

  hasPending(): boolean {
    return this.running.size > 0
  }

  /** The tasks still running, for a parked turn's `turn:waiting`. */
  pending(): BackgroundTask[] {
    return [...this.running.values()].filter((t) => t.status === 'running')
  }

  /**
   * `system/background_tasks_changed`: the full list of live background tasks. A task that ends sends
   * its own events before it leaves the list, so one that leaves without them died unannounced. An
   * empty list also makes every unregistered row stale.
   */
  onTasksChanged(obj: Record<string, unknown>): StreamEvent[] {
    if (!Array.isArray(obj.tasks)) return []
    const live = new Set(obj.tasks.map((t: { task_id?: string } | null) => t?.task_id))
    const events: StreamEvent[] = []
    for (const id of this.listed) {
      if (live.has(id)) continue
      this.listed.delete(id)
      const task = this.running.get(id)
      if (!task) continue
      this.running.delete(id)
      this.subagentTaskIds.delete(id)
      events.push(
        this.makeEvent('agent:task-done', task.label, {
          backgroundTask: { ...task, status: 'abandoned', finishedAt: Date.now() }
        })
      )
    }
    for (const id of live) if (id && this.running.has(id)) this.listed.add(id)
    if (live.size === 0) events.push(...this.closeUnregisteredRows())
    return events
  }

  /** `system/task_started`: register the task, a subagent under its first spawning call. */
  onTaskStarted(obj: Record<string, unknown>): StreamEvent[] {
    const taskId = obj.task_id as string | undefined
    if (!taskId) return []
    const taskType = obj.task_type as string | undefined
    const prompt = obj.prompt as string | undefined
    const subagentType = obj.subagent_type as string | undefined
    // A spawned agent (Agent/Task tool) versus a plain run_in_background Bash task. `task_type` is
    // the main signal, but `prompt` and `subagent_type` are checked too, since the CLI does not
    // document every `task_type` value.
    const isSubagent = taskType === 'local_agent' || prompt != null || subagentType != null
    let toolUseId = obj.tool_use_id as string | undefined
    if (isSubagent && toolUseId) {
      const spawnId = this.spawnToolUseIds.get(taskId)
      if (spawnId) toolUseId = spawnId
      else setCapped(this.spawnToolUseIds, taskId, toolUseId)
    }
    const task: BackgroundTask = {
      id: taskId,
      toolUseId,
      taskType,
      label: (obj.description as string) || 'Background task',
      startedAt: Date.now(),
      status: 'running',
      ...(this.stoppable && { stoppable: true }),
      ...(isSubagent && {
        subagent: {
          source: 'claude-native',
          ...(prompt != null && { prompt }),
          ...(subagentType != null && { role: subagentType })
        }
      })
    }
    if (isSubagent) this.subagentTaskIds.add(taskId)
    this.running.set(taskId, task)
    return [this.makeEvent('agent:task-started', task.label, { backgroundTask: { ...task } })]
  }

  /** `system/task_updated`: a status patch; a terminal one parks the record for the notification. */
  onTaskUpdated(obj: Record<string, unknown>): StreamEvent[] {
    const taskId = obj.task_id as string | undefined
    if (!taskId) return []
    const status = (obj.patch as { status?: string } | undefined)?.status
    const stopped = status === 'killed'
    const terminal = status === 'completed' || status === 'failed' || stopped
    const existing = this.running.get(taskId)
    const task: BackgroundTask = {
      ...(existing ?? {
        id: taskId,
        label: 'Background task',
        startedAt: Date.now(),
        status: 'running'
      })
    }
    if (status === 'completed') task.status = 'done'
    else if (status === 'failed') task.status = 'failed'
    else if (stopped) Object.assign(task, STOPPED)
    if (terminal) {
      task.finishedAt = Date.now()
      this.running.delete(taskId)
      // The CLI's `task_notification` follows the terminal patch, so the full record is parked and
      // the notification keeps its label, `toolUseId` and subagent prompt. Without that, the label
      // would be the result summary, seen as whole reports. Bounded.
      if (existing) setCapped(this.endedTasks, taskId, existing)
    } else if (existing) {
      this.running.set(taskId, task)
      if (status === 'paused') this.listed.delete(taskId)
    }
    return [this.makeEvent('agent:task-updated', task.label, { backgroundTask: task })]
  }

  /** `system/task_notification`: the task is done, with its result summary. */
  onTaskNotification(obj: Record<string, unknown>): StreamEvent[] {
    const taskId = obj.task_id as string | undefined
    if (!taskId) return []
    const status = obj.status as string | undefined
    const summary = obj.summary as string | undefined
    const existing = this.running.get(taskId) ?? this.endedTasks.get(taskId)
    const wasSubagent = existing?.subagent != null || this.subagentTaskIds.has(taskId)
    const task: BackgroundTask = {
      ...(existing ?? {
        id: taskId,
        // Never the summary: that is the task's RESULT, and consumers
        // merge a defined label over the one task_started carried.
        label: 'Background task',
        startedAt: Date.now(),
        status: 'running'
      })
    }
    if (status === 'stopped') Object.assign(task, STOPPED)
    else task.status = status === 'failed' ? 'failed' : 'done'
    task.finishedAt = Date.now()
    task.outputFile = obj.output_file as string | undefined
    // Consumers merge `subagent` fields across events rather than
    // replacing — this notification learns `result`; prompt/role ride
    // along from the parked record when the terminal patch preceded us.
    if (wasSubagent) {
      task.subagent = {
        ...existing?.subagent,
        source: 'claude-native',
        ...(summary != null && { result: summary })
      }
    }
    this.running.delete(taskId)
    this.endedTasks.delete(taskId)
    this.subagentTaskIds.delete(taskId)
    return [this.makeEvent('agent:task-done', task.label, { backgroundTask: task })]
  }

  /**
   * Routes a subagent's block (tagged with `parent_tool_use_id`) onto its task as
   * `agent:task-updated`, not the parent's round. The miss branch must not register it: with no
   * `task_id` yet nothing clears it, and `hasPendingBackgroundTasks` stays true.
   */
  routeSubagentStep(
    parentToolUseId: string,
    step: SubagentStep,
    taskDescription?: string,
    subagentType?: string,
    model?: string
  ): StreamEvent[] {
    const task = this.findTaskByToolUseId(parentToolUseId)
    if (task) {
      // The full subagent prompt already went out on `task-started` and the renderer merges by id,
      // so it is not resent per step. Only the model the subagent actually replied with is sent,
      // when first seen or changed, and kept on the record.
      const actual = model && model !== SYNTHETIC_MODEL ? model : undefined
      let subagent: BackgroundTask['subagent']
      if (actual && task.subagent?.model !== actual) {
        task.subagent = { source: 'claude-native', ...task.subagent, model: actual }
        subagent = { source: 'claude-native', model: actual }
      }
      return [
        this.makeEvent('agent:task-updated', task.label, {
          backgroundTask: { ...task, subagent },
          subagentStep: step
        })
      ]
    }
    if (this.debug) {
      console.warn(
        `[StreamParser] Child message for unregistered task (tool_use_id=${parentToolUseId}) — emitting an unregistered snapshot`
      )
    }
    const ephemeral: BackgroundTask = {
      id: parentToolUseId,
      toolUseId: parentToolUseId,
      taskType: 'local_agent',
      label: taskDescription || 'Subagent',
      startedAt: Date.now(),
      status: 'running',
      subagent: {
        source: 'claude-native',
        ...(subagentType != null && { role: subagentType }),
        ...(model && model !== SYNTHETIC_MODEL && { model })
      }
    }
    if (!this.unregisteredRows.has(parentToolUseId)) {
      setCapped(this.unregisteredRows, parentToolUseId, ephemeral)
    }
    return [
      this.makeEvent('agent:task-updated', ephemeral.label, {
        backgroundTask: ephemeral,
        subagentStep: step
      })
    ]
  }

  /**
   * Closes unregistered rows on an EMPTY `background_tasks_changed` list and at session end; only
   * that is safe, since rows key by `tool_use_id` and snapshots by `task_id`. A stale row can
   * outlive its subagent until all background work ends.
   */
  closeUnregisteredRows(): StreamEvent[] {
    const events: StreamEvent[] = []
    for (const [id, row] of this.unregisteredRows) {
      this.unregisteredRows.delete(id)
      events.push(
        this.makeEvent('agent:task-done', row.label, {
          backgroundTask: { ...row, status: 'done', finishedAt: Date.now() }
        })
      )
    }
    return events
  }

  /**
   * Closes every row once the session's process is gone or replaced: no more task lines will come.
   * `abandoned`, because a command can outlive the CLI that started it.
   */
  closeAll(): StreamEvent[] {
    const tasks = [...this.running.values()]
    this.running.clear()
    return [
      ...tasks.map((task) =>
        this.makeEvent('agent:task-done', task.label, {
          backgroundTask: { ...task, status: 'abandoned', finishedAt: Date.now() }
        })
      ),
      ...this.closeUnregisteredRows()
    ]
  }

  /** Linear scan: the running map holds at most a handful of background tasks per terminal. */
  private findTaskByToolUseId(toolUseId: string): BackgroundTask | undefined {
    for (const task of this.running.values()) {
      if (task.toolUseId === toolUseId) return task
    }
    return undefined
  }
}
