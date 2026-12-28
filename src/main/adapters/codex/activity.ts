import {
  clipToolResult,
  type BackgroundTask,
  type HandoffData,
  type StreamEvent
} from '@shared/streamEvents'
import { formatShellSummary } from '@shared/chat/shellCommand'

type Wire = Record<string, unknown>
type Emit = (type: StreamEvent['type'], message: string, extra: Partial<StreamEvent>) => void
export function record(value: unknown): Wire {
  return value && typeof value === 'object' ? (value as Wire) : {}
}
function output(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value ?? '')
}

/** Owned by one accepted turn. Completion snapshots can arrive without starts. */
export class CodexActivity {
  private inputs = new Map<string, Wire>()
  private progress = new Map<string, ReturnType<typeof clipToolResult>>()
  readonly files = new Map<string, HandoffData['filesChanged'][number]>()
  constructor(
    private owner: string[],
    private children: Map<string, BackgroundTask>,
    private emit: Emit
  ) {}
  private key(...ids: string[]): string {
    return JSON.stringify([...this.owner, ...ids])
  }

  update(method: string, data: Wire): void {
    if (method === 'turn/diff/updated' && typeof data.diff === 'string') {
      const callId = this.key('preview', 'diff')
      if (!this.inputs.has(callId)) {
        this.inputs.set(callId, {})
        this.emit('agent:tool-use', 'Turn diff', { callId, toolName: 'Diff' })
      }
      this.progress.set(callId, clipToolResult(data.diff))
      this.emit('agent:tool-progress', 'Turn diff', { callId, ...this.progress.get(callId) })
      return
    }
    const id = data.itemId
    if (typeof id !== 'string' || !this.inputs.has(id)) return
    const delta =
      method === 'item/commandExecution/outputDelta'
        ? data.delta
        : method === 'item/mcpToolCall/progress'
          ? data.message
          : undefined
    if (typeof delta !== 'string') return
    const prev = this.progress.get(id)
    const next = clipToolResult((prev?.content ?? '') + delta, { preferTail: true })
    this.progress.set(id, next)
    this.emit('agent:tool-progress', 'Progress', { callId: this.key(id), ...next })
  }

  fileChanges(id: string): unknown {
    const item = this.inputs.get(id)
    return item?.type === 'fileChange' ? item.changes : undefined
  }

  finish(): void {
    const callId = this.key('preview', 'diff')
    const preview = this.progress.get(callId)
    if (preview) this.emit('agent:tool-result', 'Turn diff', { callId, ...preview })
  }

  item(raw: Wire, done: boolean): void {
    const id = raw.id
    if (typeof id !== 'string') return
    const prior = this.inputs.get(id)
    const item = { ...prior, ...raw }
    const callId = this.key(id)
    const result = record(item.result)
    const exitCode = typeof item.exitCode === 'number' ? item.exitCode : undefined
    const failed =
      item.status === 'failed' ||
      item.status === 'declined' ||
      !!item.error ||
      result.isError === true ||
      !!exitCode
    let toolName: string, summary: string, toolInput: unknown, value: unknown
    switch (item.type) {
      case 'fileChange': {
        if (!done) {
          this.inputs.set(id, item)
          return
        }
        const changes = Array.isArray(item.changes) ? item.changes : []
        for (const change of changes.map(record)) {
          const path = change.path
          if (typeof path !== 'string' || !path) continue
          const kind = record(change.kind).type ?? change.kind
          const action = kind === 'add' ? 'created' : kind === 'delete' ? 'deleted' : 'modified'
          const success =
            item.status === 'completed' && !failed && change.status !== 'failed' && !change.error
          const fileId = this.key(id, path)
          if (success) this.files.set(path, { path, action })
          this.emit(
            success ? 'agent:file-edit' : 'agent:tool-use',
            success ? action + ' ' + path : 'Edit failed: ' + path,
            {
              callId: fileId,
              toolName: success ? 'file_change' : 'Failed edit',
              toolInput: { file_path: path, kind: change.kind }
            }
          )
          this.emit('agent:tool-result', path, {
            callId: fileId,
            isError: !success,
            ...clipToolResult(output(change.error ?? item.error ?? change.diff ?? item.status))
          })
        }
        return
      }
      case 'commandExecution':
        toolName = 'command_execution'
        summary = formatShellSummary(
          String(item.command ?? ''),
          typeof item.description === 'string' ? item.description : undefined,
          80
        )
        toolInput = { command: item.command, cwd: item.cwd }
        value = item.aggregatedOutput
        break
      case 'mcpToolCall':
        toolName = 'mcp__' + item.server + '__' + item.tool
        summary = toolName
        toolInput = item.arguments
        value = item.error ?? item.result
        break
      case 'webSearch':
        toolName = 'web_search'
        summary = 'Search: ' + String(item.query ?? '').slice(0, 100)
        toolInput = { query: item.query, action: item.action }
        value = item.action ?? item.query
        break
      case 'collabAgentToolCall':
        toolName = item.tool === 'spawnAgent' ? 'codex_spawn_agent' : String(item.tool)
        summary = String(item.tool)
        toolInput = {
          prompt: item.prompt,
          model: item.model,
          receiverThreadIds: item.receiverThreadIds
        }
        value = item.agentsStates
        break
      default:
        return
    }
    if (!prior) this.emit('agent:tool-use', summary, { callId, toolName, toolInput })
    if (!done) {
      this.inputs.set(id, item)
      return
    }
    if (item.type === 'collabAgentToolCall') this.childStates(item, callId)
    const progress = this.progress.get(id)
    this.emit('agent:tool-result', summary, {
      callId,
      isError: failed,
      exitCode,
      durationMs: typeof item.durationMs === 'number' ? item.durationMs : undefined,
      ...(value == null && progress
        ? progress
        : clipToolResult(output(value ?? item.status), { preferTail: failed }))
    })
    this.inputs.delete(id)
    this.progress.delete(id)
  }

  private childStates(item: Wire, callId: string): void {
    const states = record(item.agentsStates)
    const ids = new Set([
      ...Object.keys(states),
      ...(Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds : [])
    ])
    for (const id of ids) {
      if (typeof id !== 'string') continue
      const state = record(states[id])
      const prior = this.children.get(id)
      if (prior?.finishedAt) continue
      const ended = ['completed', 'errored', 'failed', 'shutdown', 'notFound'].includes(
        String(state.status)
      )
      const task: BackgroundTask = prior ?? {
        id: this.key('child', id),
        toolUseId: callId,
        taskType: 'local_agent',
        label: id,
        startedAt: Date.now(),
        status: 'running',
        subagent: {
          source: 'codex-native',
          ...(typeof item.prompt === 'string' && { prompt: clipToolResult(item.prompt).content }),
          ...(typeof item.model === 'string' && { model: item.model })
        }
      }
      if (!prior) this.emit('agent:task-started', id, { backgroundTask: { ...task } })
      if (ended) {
        task.finishedAt = Date.now()
        task.status = state.status === 'completed' ? 'done' : 'failed'
        if (typeof state.message === 'string')
          task.subagent = { ...task.subagent!, result: clipToolResult(state.message).content }
        this.emit('agent:task-done', id, { backgroundTask: task })
        this.emit('agent:handoff', id, {
          callId: task.toolUseId,
          content: task.subagent?.result,
          isError: task.status === 'failed'
        })
      }
      this.children.set(id, task)
    }
  }
}
