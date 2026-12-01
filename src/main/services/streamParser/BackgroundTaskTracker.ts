/**
 * The background-task registry of one Claude-dialect stream: `run_in_background`
 * Bash calls and spawned subagents (`Agent`/`Task`), from `system/task_*`
 * lines. It decides parked-vs-done at `result` time (a running task makes the
 * turn `turn:waiting`), mirrors each transition as an `agent:task-*` event, and
 * routes a subagent's own messages onto its task as steps. Electron-free.
 */
import type {
  BackgroundTask,
  StreamEvent,
  StreamEventType,
  SubagentStep
} from '../../../shared/streamEvents'
import { SYNTHETIC_MODEL } from './contextWindow'

/** Cap on the insertion-ordered maps that outlive a task (see the fields). */
const MAX_ENDED_TASKS = 100

type MakeEvent = (
  type: StreamEventType,
  message: string,
  extra?: Partial<StreamEvent>
) => StreamEvent

/** Set `key` on an insertion-ordered map, evicting the oldest entry past the cap. */
function setCapped<V>(map: Map<string, V>, key: string, value: V): void {
  map.set(key, value)
  if (map.size > MAX_ENDED_TASKS) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
}

export class BackgroundTaskTracker {
  /**
   * In-flight background tasks, keyed by CLI `task_id`. Populated from
   * `system/task_started`; entries are removed when they reach a terminal
   * status (`task_updated`/`task_notification`). Deliberately NOT reset on
   * `system/init` — a background task outlives the turn that spawned it, and
   * the CLI auto-resumes the conversation when it completes. A non-empty map at
   * `result` time means the turn is *parked*, not finished (→ `turn:waiting`).
   */
  readonly running = new Map<string, BackgroundTask>()
  /**
   * Task ids known to be a spawned agent (`task_started` carried a subagent
   * signal), tracked separately from `running` because `task_updated`
   * already deletes the entry on its terminal patch — by the time
   * `task_notification` arrives (always after `task_updated` in the observed
   * ordering) the main map no longer has it. Cleared alongside the task at
   * `task_notification`.
   */
  private readonly subagentTaskIds = new Set<string>()
  /**
   * Tasks whose `task_updated` terminal patch already removed them from
   * `running`, parked here until their `task_notification` arrives so
   * that notification's `agent:task-done` carries the real label/toolUseId/
   * subagent prompt rather than a stub. Insertion-ordered and capped — a task
   * that ends with no notification is evicted once the cap is hit.
   */
  private readonly endedTasks = new Map<string, BackgroundTask>()
  /**
   * The `tool_use_id` of the call that first spawned each subagent task, kept
   * after the task ends. A subagent resumed with `SendMessage` reuses its
   * `task_id`, but the second `task_started` carries the SendMessage call's id
   * while the resumed subagent's own messages stay tagged with the original
   * spawning id — so the task keeps routing by the id it was spawned with.
   * Insertion-ordered and capped like `endedTasks`.
   */
  private readonly spawnToolUseIds = new Map<string, string>()
  /**
   * Rows `routeSubagentStep` emitted for a child message whose spawning call is
   * not in `running` (keyed by that call's `tool_use_id`). They are not
   * registered, so no `task_updated` / `task_notification` ever finishes them;
   * `system/background_tasks_changed` clears them once the CLI stops listing
   * them. Insertion-ordered and capped like `endedTasks`.
   */
  private readonly unregisteredRows = new Map<string, BackgroundTask>()

  constructor(
    private readonly makeEvent: MakeEvent,
    private readonly debug: boolean
  ) {}

  /** True while a task is in flight (see the parser's `hasPendingBackgroundTasks`). */
  hasPending(): boolean {
    return this.running.size > 0
  }

  /** The tasks still running, for a parked turn's `turn:waiting`. */
  pending(): BackgroundTask[] {
    return [...this.running.values()].filter((t) => t.status === 'running')
  }

  /**
   * `system/background_tasks_changed`: an empty list means nothing is running,
   * so every unregistered row is stale.
   */
  onTasksChanged(obj: Record<string, unknown>): StreamEvent[] {
    if (Array.isArray(obj.tasks) && obj.tasks.length === 0) {
      return this.closeUnregisteredRows()
    }
    return []
  }

  /** `system/task_started`: register the task, a subagent under its first spawning call. */
  onTaskStarted(obj: Record<string, unknown>): StreamEvent[] {
    const taskId = obj.task_id as string | undefined
    if (!taskId) return []
    const taskType = obj.task_type as string | undefined
    const prompt = obj.prompt as string | undefined
    const subagentType = obj.subagent_type as string | undefined
    // A spawned agent (`Agent`/`Task` tool) vs. a plain `run_in_background`
    // Bash task — `task_type` is the primary signal but `prompt`/
    // `subagent_type` are checked too since the CLI hasn't documented the
    // full set of `task_type` values.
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
    const terminal = status === 'completed' || status === 'failed'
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
    if (terminal) {
      task.finishedAt = Date.now()
      this.running.delete(taskId)
      // The CLI's task_notification follows this terminal patch. Park
      // the full record so that notification can carry label/toolUseId/
      // subagent prompt instead of rebuilding a stub whose label is the
      // result summary (observed: subagent rows persisted with the whole
      // report as their label). Bounded; drained by the notification.
      if (existing) setCapped(this.endedTasks, taskId, existing)
    } else if (existing) {
      this.running.set(taskId, task)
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
    task.status = status === 'failed' ? 'failed' : 'done'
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
   * Route one unit of a subagent's own activity (a text / tool_use /
   * tool_result block from a message tagged with `parent_tool_use_id`) onto
   * its spawning task as an `agent:task-updated` event, instead of letting it
   * leak into the parent's round as `agent:reasoning` / `agent:tool-use` /
   * `agent:tool-result`.
   *
   * `task_started` normally registers the task (keyed by the spawning tool's
   * `tool_use_id`) before any child message arrives — confirmed by the
   * captured wire format (`docs/logs/claude-subagent-stream-capture-*.ndjson`):
   * `task_started` is line 8, the first tagged child message is line 13.
   *
   * The miss branch below (defensive; not observed with the real CLI) must
   * NOT register anything in `running`/`subagentTaskIds`: we have no
   * CLI `task_id` yet, and a synthetic entry keyed by the tool_use_id would
   * never be reconciled or cleared by the real `task_updated`/
   * `task_notification` (which key by `task_id`) — that would permanently
   * wedge `hasPendingBackgroundTasks()` true and turn every later `result`
   * into `turn:waiting`, defeating the idle-reaper guard. Instead it emits a
   * one-off, unregistered task snapshot on `agent:task-updated`; the renderer
   * creates-or-merges by `backgroundTask.id`, and the real `task_started` /
   * `task_notification` (if they still arrive) resolve it normally once seen.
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
      // `subagent` (the full prompt) already went out on task-started; the
      // renderer merges by id, so re-sending it per step is wasted IPC. The one
      // exception is the model the subagent actually replied with (the spawn
      // only carried the alias, or nothing): sent when first seen or changed.
      // Kept on the registry record so the task's later events carry it too.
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
   * Close every unregistered row with the terminal event a real finish
   * produces, and stop tracking them. Called when `system/background_tasks_changed`
   * reports an EMPTY list (the CLI has nothing running, so any row still shown
   * as running is stale) and when the session ends.
   *
   * Only an empty snapshot is a safe signal: rows are keyed by a tool_use_id
   * while snapshots list task_ids, so a non-empty snapshot cannot say whether a
   * given row's subagent is among the running tasks. Trade-off: a stale row can
   * outlive its subagent until all background work has finished. Registered
   * tasks are not touched; they keep their lifecycle from `task_updated` /
   * `task_notification`, whereas unregistered rows have no terminal event.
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

  /** Find the in-flight background task whose `tool_use_id` matches a child
   *  message's `parent_tool_use_id`. Linear scan — the map holds at most a
   *  handful of concurrent background tasks per terminal. */
  private findTaskByToolUseId(toolUseId: string): BackgroundTask | undefined {
    for (const task of this.running.values()) {
      if (task.toolUseId === toolUseId) return task
    }
    return undefined
  }
}
