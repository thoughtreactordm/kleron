import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../../shared/streamEvents'
import { LOOP_EXECUTOR_IDS } from '../../../../shared/loop'
import {
  LocalAgentExecutor,
  createLocalAgentExecutor,
  resolveLocalAgent,
  type LocalAgentSession,
  type StreamEventListener
} from './LocalAgentExecutor'

/** Minimal start-opts shape used by the fake session (avoids importing electron). */
interface FakeStartOpts {
  conversationId: string
  cwd: string
  model?: string
  effort?: string
  brand?: string
  agentLabel?: string
}

function makeSession(opts?: {
  onSend?: (conversationId: string, text: string) => void
  sendResult?: boolean
}): LocalAgentSession & {
  starts: FakeStartOpts[]
  interrupted: string[]
  stopped: string[]
  permissions: Array<{ conversationId: string; requestId: string }>
} {
  const starts: FakeStartOpts[] = []
  const interrupted: string[] = []
  const stopped: string[] = []
  const permissions: Array<{ conversationId: string; requestId: string }> = []

  return {
    starts,
    interrupted,
    stopped,
    permissions,
    async start(startOpts) {
      starts.push(startOpts as FakeStartOpts)
      return `stream:${startOpts.conversationId}`
    },
    sendUser(conversationId, text) {
      opts?.onSend?.(conversationId, text)
      return opts?.sendResult ?? true
    },
    interrupt(conversationId) {
      interrupted.push(conversationId)
    },
    stop(conversationId) {
      stopped.push(conversationId)
    },
    setPermissionMode() {
      return true
    },
    respondToPermission(conversationId, decision) {
      permissions.push({ conversationId, requestId: decision.requestId })
      return true
    }
  }
}

function streamBus(): {
  emit: (events: StreamEvent[]) => void
  onStreamEvents: (listener: StreamEventListener) => () => void
} {
  const listeners = new Set<StreamEventListener>()
  return {
    emit(events) {
      for (const listener of listeners) listener(events)
    },
    onStreamEvents(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

function ev(
  type: StreamEvent['type'],
  agentId: string,
  partial: Partial<StreamEvent> = {}
): StreamEvent {
  return {
    type,
    agentId,
    timestamp: Date.now(),
    message: partial.message ?? '',
    ...partial
  }
}

describe('resolveLocalAgent', () => {
  it('resolves bare brands, brand:model, and catalog-style ids', () => {
    expect(resolveLocalAgent('claude')).toEqual({ brand: 'claude', label: 'claude' })
    expect(resolveLocalAgent('openai:gpt-5.4')).toEqual({
      brand: 'openai',
      model: 'gpt-5.4',
      label: 'openai:gpt-5.4'
    })
    expect(resolveLocalAgent('claude-opus-4.8')).toEqual({
      brand: 'claude',
      model: 'claude-opus-4-8',
      label: 'claude-opus-4.8'
    })
    expect(resolveLocalAgent('codex-gpt-5.4')).toEqual({
      brand: 'openai',
      model: 'gpt-5.4',
      label: 'codex-gpt-5.4'
    })
    expect(resolveLocalAgent('cursor-composer-2.5')).toEqual({
      brand: 'cursor',
      model: 'composer-2.5',
      label: 'cursor-composer-2.5'
    })
    expect(resolveLocalAgent(undefined, { brand: 'ollama', model: 'qwen3:8b' })).toEqual({
      brand: 'ollama',
      model: 'qwen3:8b',
      label: 'qwen3:8b'
    })
    expect(resolveLocalAgent('openrouter:anthropic/claude-sonnet-4')).toEqual({
      brand: 'openrouter',
      model: 'anthropic/claude-sonnet-4',
      label: 'openrouter:anthropic/claude-sonnet-4'
    })
  })
})

describe('LocalAgentExecutor', () => {
  it('dispatches a local brand turn and populates IterationRecord + ExecStatus', async () => {
    const bus = streamBus()
    const session = makeSession({
      onSend(conversationId) {
        const agentId = `stream:${conversationId}`
        queueMicrotask(() => {
          bus.emit([
            ev('agent:reasoning', agentId, { content: 'fixed the test' }),
            ev('agent:usage', agentId, {
              turnInputTokens: 10,
              turnOutputTokens: 20,
              turnCostUsd: 0.01
            }),
            ev('agent:file-edit', agentId, {
              toolInput: { file_path: 'src/foo.ts' }
            }),
            ev('turn:end', agentId, { message: 'ok' })
          ])
        })
      }
    })

    const executor = createLocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp/project',
      mintId: (() => {
        let n = 0
        return () => `id-${++n}`
      })()
    })

    const handle = await executor.dispatch({
      runId: 'run-1',
      nodeId: 'task-1',
      iteration: 0,
      prompt: 'fix the failing test',
      agentId: 'claude-sonnet',
      effort: 'medium'
    })

    expect(handle.executorId).toBe(LOOP_EXECUTOR_IDS.LOCAL_AGENT)
    expect(session.starts[0]).toMatchObject({
      cwd: '/tmp/project',
      brand: 'claude',
      model: 'claude-sonnet',
      effort: 'medium'
    })
    expect(session.stopped).toHaveLength(1)

    const status = await executor.poll(handle)
    expect(status.status).toBe('done')
    expect(status.output).toBe('fixed the test')
    expect(status.tokensUsed).toBe(30)
    expect(status.costUsd).toBe(0.01)
    expect(status.filesChanged).toEqual(['src/foo.ts'])

    const record = executor.getIterationRecord(handle.id)
    expect(record).toMatchObject({
      runId: 'run-1',
      nodeId: 'task-1',
      iteration: 0,
      nodeKind: 'task',
      status: 'done',
      executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT,
      output: 'fixed the test',
      tokensUsed: 30,
      costUsd: 0.01,
      filesChanged: ['src/foo.ts']
    })
    expect(record?.startedAt).toBeTruthy()
    expect(record?.endedAt).toBeTruthy()
  })

  it('cancel interrupts an in-flight turn', async () => {
    const bus = streamBus()
    let resolveSend!: () => void
    const sendGate = new Promise<void>((r) => {
      resolveSend = r
    })

    const session = makeSession({
      onSend() {
        // Hold the turn open until cancel fires.
        void sendGate
      }
    })

    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp/project',
      mintId: () => 'fixed'
    })

    const dispatchPromise = executor.dispatch({
      runId: 'run-2',
      nodeId: 'task-2',
      iteration: 1,
      prompt: 'long running',
      agentId: 'openai:gpt-5.4'
    })

    // Wait until start+sendUser have happened.
    await vi.waitFor(() => {
      expect(session.starts.length).toBe(1)
    })

    const handleId = `${LOOP_EXECUTOR_IDS.LOCAL_AGENT}:run-2:task-2:1:fixed`
    await executor.cancel({ id: handleId, executorId: LOOP_EXECUTOR_IDS.LOCAL_AGENT })
    resolveSend()

    const handle = await dispatchPromise
    expect(session.interrupted.length).toBeGreaterThanOrEqual(1)

    const status = await executor.poll(handle)
    expect(status.status).toBe('cancelled')

    const record = executor.getIterationRecord(handle.id)
    expect(record?.status).toBe('cancelled')
  })

  it('AbortSignal cancels the turn', async () => {
    const bus = streamBus()
    const session = makeSession()
    const controller = new AbortController()

    const executor = createLocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'abort-id'
    })

    // Abort before dispatch starts consuming the turn.
    controller.abort()

    const handle = await executor.dispatch({
      runId: 'run-3',
      nodeId: 'task-3',
      iteration: 0,
      prompt: 'nope',
      agentId: 'cursor',
      signal: controller.signal
    })

    const status = await executor.poll(handle)
    expect(status.status).toBe('cancelled')
  })

  it('auto-allows permission requests during a loop turn', async () => {
    const bus = streamBus()
    const session = makeSession({
      onSend(conversationId) {
        const agentId = `stream:${conversationId}`
        queueMicrotask(() => {
          bus.emit([
            ev('agent:permission-request', agentId, {
              permission: {
                requestId: 'req-1',
                toolName: 'Bash',
                toolInput: { command: 'ls' }
              }
            }),
            ev('turn:end', agentId)
          ])
        })
      }
    })

    const executor = createLocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'perm'
    })

    await executor.dispatch({
      runId: 'run-4',
      nodeId: 'task-4',
      iteration: 0,
      prompt: 'list files',
      agentId: 'claude'
    })

    expect(session.permissions).toEqual([
      { conversationId: expect.stringContaining('ouro-'), requestId: 'req-1' }
    ])
  })

  it('fails cleanly when sendUser is rejected', async () => {
    const bus = streamBus()
    const session = makeSession({ sendResult: false })
    const executor = createLocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'reject'
    })

    const handle = await executor.dispatch({
      runId: 'run-5',
      nodeId: 'task-5',
      iteration: 0,
      prompt: 'hi',
      agentId: 'claude'
    })

    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/rejected sendUser/)
  })
})
