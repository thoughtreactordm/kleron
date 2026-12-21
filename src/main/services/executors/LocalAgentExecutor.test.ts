import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent } from '../../../shared/streamEvents'
import type { PermissionDecision, PermissionHandler, ToolGate } from '../../../shared/permissions'
import { createToolGate } from '../toolGate'
import { EXECUTOR_IDS } from '../../../shared/executors'
import {
  LocalAgentExecutor,
  pickFallbackBrand,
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
  permissionHandler?: PermissionHandler
  toolGate?: ToolGate
  projectRoot?: string
}

function makeSession(opts?: {
  onSend?: (conversationId: string, text: string) => void
  sendResult?: boolean
}): LocalAgentSession & {
  starts: FakeStartOpts[]
  interrupted: string[]
  stopped: string[]
  permissions: Array<{ conversationId: string; requestId: string }>
  modes: string[]
} {
  const starts: FakeStartOpts[] = []
  const interrupted: string[] = []
  const stopped: string[] = []
  const permissions: Array<{ conversationId: string; requestId: string }> = []
  const modes: string[] = []

  return {
    starts,
    interrupted,
    stopped,
    permissions,
    modes,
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
    setPermissionMode(_conversationId, mode) {
      modes.push(mode)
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
    expect(resolveLocalAgent('cursor-opus-5.5')).toEqual({
      brand: 'cursor',
      model: 'claude-opus-5-5',
      label: 'cursor-opus-5.5'
    })
    expect(resolveLocalAgent('cursor-sonnet')).toEqual({
      brand: 'cursor',
      model: 'claude-sonnet-4-6',
      label: 'cursor-sonnet'
    })
    expect(resolveLocalAgent('cursor-fable-5.2')).toEqual({
      brand: 'cursor',
      model: 'claude-fable-5-2',
      label: 'cursor-fable-5.2'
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

  it('routes unknown and omitted ids to the provided fallback brand instead of assuming claude', () => {
    expect(resolveLocalAgent('custom-model', undefined, 'openai')).toEqual({
      brand: 'openai',
      model: 'custom-model',
      label: 'custom-model'
    })
    expect(resolveLocalAgent(undefined, undefined, 'cursor')).toEqual({
      brand: 'cursor',
      label: 'cursor'
    })
    expect(() => resolveLocalAgent('custom-model', undefined, null)).toThrow(
      /Unknown agent "custom-model"/
    )
    expect(() => resolveLocalAgent(undefined, undefined, null)).toThrow(/No agent was specified/)
  })
})

describe('pickFallbackBrand', () => {
  it('prefers configured chat.defaultModel when its CLI is available or unprobed', () => {
    expect(pickFallbackBrand({ defaultModel: 'codex-gpt-5.4', capabilities: null })).toBe('openai')
    expect(
      pickFallbackBrand({
        defaultModel: 'cursor-composer-2.5',
        capabilities: { 'cli.claude': { available: true }, 'cli.cursor': { available: true } }
      })
    ).toBe('cursor')
  })

  it('skips an unavailable configured default and picks an installed non-Claude CLI or Ollama', () => {
    expect(
      pickFallbackBrand({
        defaultModel: 'claude-sonnet',
        capabilities: {
          'cli.claude': { available: false },
          'cli.codex': { available: true },
          'cli.cursor': { available: false },
          'cli.kiro': { available: false }
        }
      })
    ).toBe('openai')
    expect(
      pickFallbackBrand({
        defaultModel: 'claude-sonnet',
        capabilities: {
          'cli.claude': { available: false },
          'cli.codex': { available: false },
          'cli.cursor': { available: false },
          'cli.kiro': { available: false }
        },
        ollamaModels: ['qwen3:8b']
      })
    ).toBe('ollama')
  })

  it('returns null when detection ran and no provider is available', () => {
    expect(
      pickFallbackBrand({
        defaultModel: 'claude-sonnet',
        capabilities: {
          'cli.claude': { available: false },
          'cli.codex': { available: false },
          'cli.cursor': { available: false },
          'cli.kiro': { available: false }
        },
        ollamaModels: []
      })
    ).toBeNull()
  })
})

describe('LocalAgentExecutor', () => {
  it('dispatches a local brand turn and populates ExecStatus', async () => {
    const bus = streamBus()
    const session = makeSession({
      onSend(conversationId) {
        const agentId = `stream:${conversationId}`
        queueMicrotask(() => {
          bus.emit([
            ev('agent:started', agentId, { sessionId: 'cli-session-1' }),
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

    const executor = new LocalAgentExecutor({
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
      prompt: 'fix the failing test',
      agentId: 'claude-sonnet',
      effort: 'medium'
    })

    expect(handle.executorId).toBe(EXECUTOR_IDS.LOCAL_AGENT)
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
    // The CLI's own session id, so a chat can fork the run later (spec-familiar Q6).
    expect(status.sessionId).toBe('cli-session-1')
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
      prompt: 'long running',
      agentId: 'openai:gpt-5.4'
    })

    // Wait until start+sendUser have happened.
    await vi.waitFor(() => {
      expect(session.starts.length).toBe(1)
    })

    const handleId = `${EXECUTOR_IDS.LOCAL_AGENT}:run-2:fixed`
    await executor.cancel({ id: handleId, executorId: EXECUTOR_IDS.LOCAL_AGENT })
    resolveSend()

    const handle = await dispatchPromise
    expect(session.interrupted.length).toBeGreaterThanOrEqual(1)

    const status = await executor.poll(handle)
    expect(status.status).toBe('cancelled')
  })

  it('steer interrupts first, then sends the instruction as the next turn of the same session', async () => {
    const bus = streamBus()
    const log: string[] = []
    const sends: string[] = []
    let agentId = ''
    const session = makeSession({
      onSend(conversationId, text) {
        agentId = `stream:${conversationId}`
        sends.push(text)
        log.push(`send ${sends.length}`)
      }
    })
    const interrupt = session.interrupt.bind(session)
    session.interrupt = (conversationId) => {
      log.push('interrupt')
      interrupt(conversationId)
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp/project'
    })

    const done = executor.dispatch({ runId: 'run-s', prompt: 'do the card', agentId: 'claude' })
    await vi.waitFor(() => expect(sends).toHaveLength(1))

    expect(executor.steer('other-run', 'nope')).toBe(false)
    expect(executor.steer('run-s', 'Only fix the test.', { interrupt: true })).toBe(true)
    expect(log).toEqual(['send 1', 'interrupt'])

    // The interrupted turn ends: the instruction goes in as the next turn, and the dispatch waits on.
    bus.emit([ev('turn:end', agentId, { message: 'Turn finished' })])
    expect(sends).toEqual(['do the card', 'Only fix the test.'])
    expect(log).toEqual(['send 1', 'interrupt', 'send 2'])
    expect(session.stopped).toEqual([])

    bus.emit([ev('turn:end', agentId, { message: 'Turn finished' })])
    const status = await executor.poll(await done)
    expect(status.status).toBe('done')
    expect(session.stopped).toHaveLength(1)
    // Once the dispatch is over, there is nothing to steer.
    expect(executor.steer('run-s', 'too late')).toBe(false)
  })

  it('steer before the prompt goes out rides with it, with no interrupt', async () => {
    const bus = streamBus()
    const sends: string[] = []
    let releaseStart!: () => void
    const started = new Promise<void>((r) => (releaseStart = r))
    const session = makeSession({
      onSend(conversationId, text) {
        sends.push(text)
        queueMicrotask(() => bus.emit([ev('turn:end', `stream:${conversationId}`)]))
      }
    })
    const start = session.start.bind(session)
    session.start = async (opts) => {
      await started
      return start(opts)
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp/project'
    })
    const done = executor.dispatch({ runId: 'run-p', prompt: 'do the card', agentId: 'claude' })
    expect(executor.steer('run-p', 'Use the new fixture.', { interrupt: true })).toBe(true)
    releaseStart()
    expect((await executor.poll(await done)).status).toBe('done')
    expect(sends).toEqual(['do the card\n\nUse the new fixture.'])
    expect(session.interrupted).toEqual([])
  })

  it('returns a rejected Codex steer to the queue ahead of later input', async () => {
    const bus = streamBus()
    const sends: string[] = []
    let agentId = ''
    let reject: (() => void) | undefined
    const session = makeSession({
      onSend(id, text) {
        agentId = 'stream:' + id
        sends.push(text)
      }
    })
    session.steer = (_id, _text, onReject) => {
      if (reject) return false
      reject = onReject
      return true
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp/project'
    })
    const done = executor.dispatch({ runId: 'run-r', prompt: 'p', agentId: 'openai:gpt-5.4' })
    await vi.waitFor(() => expect(sends).toHaveLength(1))
    expect(executor.steer('run-r', 'first')).toBe(true)
    expect(executor.steer('run-r', 'second')).toBe(true)
    reject!()
    bus.emit([ev('turn:end', agentId)])
    expect(sends).toEqual(['p', 'first\n\nsecond'])
    bus.emit([ev('turn:end', agentId)])
    expect((await executor.poll(await done)).status).toBe('done')
  })

  it('hands a steer to a session that takes it between tool calls, so the turn runs on', async () => {
    const bus = streamBus()
    const sends: string[] = []
    const inTurn: string[] = []
    let agentId = ''
    const session = makeSession({
      onSend(conversationId, text) {
        agentId = `stream:${conversationId}`
        sends.push(text)
      }
    })
    session.steer = (_conversationId, text) => {
      inTurn.push(text)
      return true
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp/project'
    })
    const done = executor.dispatch({ runId: 'run-h', prompt: 'p', agentId: 'ollama:qwen3:8b' })
    await vi.waitFor(() => expect(sends).toHaveLength(1))

    expect(executor.steer('run-h', 'Use b instead.')).toBe(true)
    expect(inTurn).toEqual(['Use b instead.'])
    // The one turn ends having taken it: no second turn.
    bus.emit([ev('turn:end', agentId)])
    expect((await executor.poll(await done)).status).toBe('done')
    expect(sends).toEqual(['p'])
    expect(session.interrupted).toEqual([])
  })

  it("won't steer a brand whose session can't take a live instruction", async () => {
    const bus = streamBus()
    const session = makeSession()
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp/project'
    })
    const controller = new AbortController()
    const done = executor.dispatch({
      runId: 'run-c',
      prompt: 'p',
      agentId: 'kimi:kimi-k2',
      signal: controller.signal
    })
    await vi.waitFor(() => expect(session.starts).toHaveLength(1))
    expect(executor.steer('run-c', 'change course', { interrupt: true })).toBe(false)
    expect(session.interrupted).toEqual([])
    controller.abort()
    await done
  })

  it('AbortSignal cancels the turn', async () => {
    const bus = streamBus()
    const session = makeSession()
    const controller = new AbortController()

    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'abort-id'
    })

    // Abort before dispatch starts consuming the turn.
    controller.abort()

    const handle = await executor.dispatch({
      runId: 'run-3',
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

    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'perm'
    })

    await executor.dispatch({
      runId: 'run-4',
      prompt: 'list files',
      agentId: 'claude'
    })

    expect(session.permissions).toEqual([
      { conversationId: expect.stringContaining('exec-'), requestId: 'req-1' }
    ])
  })

  it('fails cleanly when sendUser is rejected', async () => {
    const bus = streamBus()
    const session = makeSession({ sendResult: false })
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'reject'
    })

    const handle = await executor.dispatch({
      runId: 'run-5',
      prompt: 'hi',
      agentId: 'claude'
    })

    const status = await executor.poll(handle)
    expect(status.status).toBe('failed')
    expect(status.error).toMatch(/rejected sendUser/)
  })

  it('keeps bypassPermissions and passes no handler when the request has none', async () => {
    const bus = streamBus()
    const session = makeSession({
      onSend(conversationId) {
        queueMicrotask(() => bus.emit([ev('turn:end', `stream:${conversationId}`)]))
      }
    })
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'plain'
    })
    await executor.dispatch({ runId: 'run-6', prompt: 'hi', agentId: 'claude' })
    expect(session.modes).toEqual(['bypassPermissions'])
    expect(session.starts[0].permissionHandler).toBeUndefined()
  })

  it('runs a gated turn in default mode and sends every request to the handler', async () => {
    const bus = streamBus()
    const answered: PermissionDecision[] = []
    // Stands in for the brand session: it answers each request through the
    // start-time handler, as ClaudeStreamSession and KiroAcpSession do.
    const session = makeSession({
      onSend(conversationId) {
        const agentId = `stream:${conversationId}`
        const handler = session.starts[0].permissionHandler!
        void (async () => {
          for (const [requestId, command] of [
            ['req-1', 'ls'],
            ['req-2', 'git push']
          ]) {
            answered.push(
              await handler({
                conversationId,
                request: { requestId, toolName: 'Bash', toolInput: { command } },
                signal: new AbortController().signal
              })
            )
          }
          // A stray card event must not be auto-allowed behind the handler's back.
          bus.emit([
            ev('agent:permission-request', agentId, {
              permission: { requestId: 'req-3', toolName: 'Bash', toolInput: {} }
            }),
            ev('turn:end', agentId)
          ])
        })()
      }
    })
    const seen: string[] = []
    const permissionHandler: PermissionHandler = async ({ request }) => {
      seen.push(request.requestId)
      const command = (request.toolInput as { command: string }).command
      return command.startsWith('git push')
        ? { requestId: request.requestId, behavior: 'deny', message: 'push needs approval' }
        : { requestId: request.requestId, behavior: 'allow' }
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp',
      mintId: () => 'gated'
    })

    const handle = await executor.dispatch({
      runId: 'run-7',
      prompt: 'push it',
      agentId: 'claude',
      permissionHandler
    })

    expect(session.starts[0].permissionHandler).toBe(permissionHandler)
    expect(session.modes).toEqual(['default'])
    expect(seen).toEqual(['req-1', 'req-2'])
    expect(answered.map((d) => d.behavior)).toEqual(['allow', 'deny'])
    expect(answered[1].message).toBe('push needs approval')
    expect(session.permissions).toEqual([])
    // The deny stopped one tool, not the turn.
    expect((await executor.poll(handle)).status).toBe('done')
  })

  it('throws instead of raising a gated run to a mode that skips the handler', async () => {
    const session = makeSession()
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: streamBus().onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    const permissionHandler: PermissionHandler = async ({ request }) => ({
      requestId: request.requestId,
      behavior: 'allow'
    })
    for (const permissionMode of ['bypassPermissions', 'acceptEdits'] as const) {
      await expect(
        executor.dispatch({
          runId: `run-${permissionMode}`,
          prompt: 'hi',
          agentId: 'claude',
          permissionHandler,
          permissionMode
        })
      ).rejects.toThrow(/gated run/)
    }
    expect(session.starts).toEqual([])
  })

  describe('with a tool gate (WS31-9)', () => {
    const allowAll = (): ToolGate => createToolGate(() => ({ allow: true, reason: 'ok' }), 'ids')

    it('kills the run when its stream reports a tool no gate decision covers', async () => {
      const bus = streamBus()
      const toolGate = allowAll()
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const session = makeSession({
        onSend: (conversationId) =>
          queueMicrotask(() => {
            const agentId = `stream:${conversationId}`
            // The hook decided toolu_1, so its result is fine…
            toolGate.decide({ tool: 'Bash', input: { command: 'ls' }, toolUseId: 'toolu_1' })
            bus.emit([ev('agent:tool-result', agentId, { callId: 'toolu_1' })])
            // …a failed call may never have reached the hook…
            bus.emit([ev('agent:tool-result', agentId, { callId: 'toolu_2', isError: true })])
            // …but toolu_3 ran and the gate never saw it.
            bus.emit([ev('agent:tool-result', agentId, { callId: 'toolu_3' })])
            bus.emit([ev('turn:end', agentId)])
          })
      })
      const executor = new LocalAgentExecutor({
        sessions: session,
        onStreamEvents: bus.onStreamEvents,
        resolveCwd: () => '/tmp'
      })
      const handle = await executor.dispatch({
        runId: 'gated',
        prompt: 'hi',
        agentId: 'claude',
        toolGate
      })
      const status = await executor.poll(handle)
      expect(status.status).toBe('failed')
      expect(status.error).toMatch(/never decided.*toolu_3|toolu_3.*never decided/s)
      expect(session.stopped.length).toBeGreaterThanOrEqual(2) // the kill, then cleanup
      expect(session.starts[0].toolGate).toBe(toolGate)
      expect(session.modes).toEqual(['default'])
      expect(warn).toHaveBeenCalled()
    })

    it('hands Antigravity its gate at dispatch now that agy holds it (D22, WS40-10)', async () => {
      const bus = streamBus()
      const session = makeSession({
        onSend: (conversationId) =>
          queueMicrotask(() => bus.emit([ev('turn:end', `stream:${conversationId}`)]))
      })
      const executor = new LocalAgentExecutor({
        sessions: session,
        onStreamEvents: bus.onStreamEvents,
        resolveCwd: () => '/tmp'
      })
      const toolGate = allowAll()
      await executor.dispatch({ runId: 'ag', prompt: 'hi', agentId: 'antigravity', toolGate })
      expect(session.starts).toHaveLength(1)
      expect(session.starts[0]).toMatchObject({ toolGate })
    })

    it("tells Kiro's model what a reasonless rejection means", async () => {
      const bus = streamBus()
      const sent: string[] = []
      const session = makeSession({
        onSend: (conversationId, text) => {
          sent.push(text)
          queueMicrotask(() => bus.emit([ev('turn:end', `stream:${conversationId}`)]))
        }
      })
      const executor = new LocalAgentExecutor({
        sessions: session,
        onStreamEvents: bus.onStreamEvents,
        resolveCwd: () => '/tmp'
      })
      await executor.dispatch({
        runId: 'k',
        prompt: 'do it',
        agentId: 'kiro',
        toolGate: allowAll()
      })
      expect(sent[0]).toMatch(/^When a tool call is rejected, Kleron policy refused it/)
      expect(sent[0].endsWith('\n\ndo it')).toBe(true)
    })

    it("hands a gated run's project root to the session (WS31-10)", async () => {
      const bus = streamBus()
      const session = makeSession({
        onSend: (conversationId) =>
          queueMicrotask(() => bus.emit([ev('turn:end', `stream:${conversationId}`)]))
      })
      const executor = new LocalAgentExecutor({
        sessions: session,
        onStreamEvents: bus.onStreamEvents,
        resolveCwd: () => '/tmp'
      })
      await executor.dispatch({
        runId: 'f',
        prompt: 'do it',
        projectRoot: '/projA',
        context: { cwd: '/projA/.claude/worktrees/familiar' },
        toolGate: allowAll()
      })
      expect(session.starts[0]).toMatchObject({
        cwd: '/projA/.claude/worktrees/familiar',
        projectRoot: '/projA'
      })
    })
  })
})

describe('LocalAgentExecutor — resuming a session (WS31-54)', () => {
  /** A session whose `--resume` spawn is dead when `resumes` says so. */
  function resumable(resumes: boolean): LocalAgentSession & {
    starts: (FakeStartOpts & { resumeSessionId?: string })[]
    sent: string[]
    bus: ReturnType<typeof streamBus>
  } {
    const bus = streamBus()
    const starts: (FakeStartOpts & { resumeSessionId?: string })[] = []
    const sent: string[] = []
    let dead = false
    return {
      starts,
      sent,
      bus,
      async start(opts) {
        starts.push(opts as FakeStartOpts & { resumeSessionId?: string })
        dead = !!opts.resumeSessionId && !resumes
        return `stream:${opts.conversationId}`
      },
      sendUser(conversationId, text) {
        if (dead) return false
        sent.push(text)
        queueMicrotask(() => bus.emit([ev('turn:end', `stream:${conversationId}`)]))
        return true
      },
      interrupt: () => undefined,
      stop: () => undefined
    }
  }

  const request = {
    runId: 'r',
    prompt: 'The owner replied: go on',
    agentId: 'claude',
    resume: { sessionId: 'cli-1', fallbackPrompt: 'Thread so far… go on' }
  }

  it('sends the reply into the resumed session', async () => {
    const session = resumable(true)
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: session.bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    const status = await executor.poll(await executor.dispatch(request))
    expect(status.status).toBe('done')
    expect(session.starts.map((s) => s.resumeSessionId)).toEqual(['cli-1'])
    expect(session.sent).toEqual(['The owner replied: go on'])
  })

  it('starts fresh with the fallback prompt when the session does not come back', async () => {
    const session = resumable(false)
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: session.bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    const status = await executor.poll(await executor.dispatch(request))
    expect(status.status).toBe('done')
    expect(session.starts.map((s) => s.resumeSessionId)).toEqual(['cli-1', undefined])
    expect(session.sent).toEqual(['Thread so far… go on'])
  })

  it('sends the fallback prompt when a Kiro session comes back under a new id (WS31-81)', async () => {
    const session = resumable(true)
    const start = session.start.bind(session)
    // Kiro reports its session at start; a load that restored nothing opened a new one.
    session.start = async (opts) => {
      const id = await start(opts)
      session.bus.emit([ev('agent:started', id, { sessionId: 'sess_new' })])
      return id
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: session.bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    const status = await executor.poll(
      await executor.dispatch({ ...request, agentId: 'kiro:auto' })
    )
    expect(status.status).toBe('done')
    expect(status.sessionId).toBe('sess_new')
    expect(session.starts.map((s) => s.resumeSessionId)).toEqual(['cli-1'])
    expect(session.sent).toEqual(['Thread so far… go on'])
  })

  it('keeps the short reply when the Kiro session comes back under its own id', async () => {
    const session = resumable(true)
    const start = session.start.bind(session)
    session.start = async (opts) => {
      const id = await start(opts)
      session.bus.emit([ev('agent:started', id, { sessionId: 'cli-1' })])
      return id
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: session.bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    await executor.poll(await executor.dispatch({ ...request, agentId: 'kiro:auto' }))
    expect(session.sent).toEqual(['The owner replied: go on'])
  })
})

describe('LocalAgentExecutor — Cursor (WS31-82)', () => {
  it('sends the fallback prompt when the Cursor session knew its chat was gone', async () => {
    const bus = streamBus()
    const sent: string[] = []
    const session: LocalAgentSession = {
      start: async (opts) => `stream:${opts.conversationId}`,
      sendUser(conversationId, text) {
        sent.push(text)
        queueMicrotask(() => bus.emit([ev('turn:end', `stream:${conversationId}`)]))
        return true
      },
      interrupt: () => undefined,
      stop: () => undefined,
      // `--resume` of a chat Cursor no longer has would open an empty one.
      lostResume: () => true
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    await executor.poll(
      await executor.dispatch({
        runId: 'r',
        prompt: 'The owner replied: go on',
        agentId: 'cursor',
        resume: { sessionId: 'chat-1', fallbackPrompt: 'Thread so far… go on' }
      })
    )
    expect(sent).toEqual(['Thread so far… go on'])
  })

  it("adds up a steered run's turns: per-turn usage sums, a session total doesn't", async () => {
    const bus = streamBus()
    let agentId = ''
    const session = makeSession({ onSend: (id) => (agentId = `stream:${id}`) })
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    const done = executor.dispatch({ runId: 'run-t', prompt: 'p', agentId: 'cursor' })
    await vi.waitFor(() => expect(agentId).not.toBe(''))
    expect(executor.steer('run-t', 'Also run the tests.')).toBe(true)
    const usage = (turnIn: number, turnCost: number): StreamEvent =>
      ev('agent:cost-update', agentId, {
        turnInputTokens: turnIn,
        turnOutputTokens: 100,
        turnCostUsd: turnCost,
        // Session totals the CLI carries for a resumed chat must not be read as the run's.
        inputTokens: 999_999,
        costUsd: 99
      })
    bus.emit([usage(18_000, 0.01), ev('turn:end', agentId)])
    bus.emit([usage(600, 0.02), ev('turn:end', agentId)])
    const status = await executor.poll(await done)
    expect(status.tokensUsed).toBe(18_800)
    expect(status.costUsd).toBeCloseTo(0.03)

    // Codex reports the session's running total: the last one is the run's.
    let codexId = ''
    const codex = makeSession({ onSend: (id) => (codexId = `stream:${id}`) })
    const codexExecutor = new LocalAgentExecutor({
      sessions: codex,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    const codexDone = codexExecutor.dispatch({ runId: 'run-x', prompt: 'p', agentId: 'openai' })
    await vi.waitFor(() => expect(codexId).not.toBe(''))
    bus.emit([ev('agent:usage', codexId, { inputTokens: 500, outputTokens: 50 })])
    bus.emit([ev('agent:usage', codexId, { inputTokens: 900, outputTokens: 90 })])
    bus.emit([ev('turn:end', codexId)])
    expect((await codexExecutor.poll(await codexDone)).tokensUsed).toBe(990)
  })
})

describe('LocalAgentExecutor — Kiro credits (WS31-81)', () => {
  it('reports the session-wide credits Kiro bills, apart from tokens', async () => {
    const bus = streamBus()
    const session: LocalAgentSession = {
      start: async (opts) => `stream:${opts.conversationId}`,
      sendUser(conversationId) {
        const agentId = `stream:${conversationId}`
        queueMicrotask(() =>
          bus.emit([
            ev('agent:usage', agentId, { turnCreditsUsed: 0.02, creditsUsed: 0.05 }),
            ev('turn:end', agentId)
          ])
        )
        return true
      },
      interrupt: () => undefined,
      stop: () => undefined
    }
    const executor = new LocalAgentExecutor({
      sessions: session,
      onStreamEvents: bus.onStreamEvents,
      resolveCwd: () => '/tmp'
    })
    const status = await executor.poll(
      await executor.dispatch({ runId: 'k', prompt: 'p', agentId: 'kiro:auto' })
    )
    expect(status.creditsUsed).toBe(0.05)
    expect(status.tokensUsed).toBeUndefined()
  })
})
