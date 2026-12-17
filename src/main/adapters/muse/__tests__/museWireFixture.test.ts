/**
 * Muse ACP wire contract (WS31-5), pinned inline.
 *
 * These shapes were recorded on Muse 1.5.0 with a local probe recorder
 * (raw captures stay local in probe-tmp/recorded/). The ndjson captures
 * were stripped from the repo: frozen blobs drift silently out of date
 * against the installed Muse and are unreviewable in diffs. Re-run a local
 * capture after a Muse update to refresh them; the shapes this adapter
 * depends on are pinned here as code — built through `wireShapes.ts`, the
 * single home shared with `museChat.test.ts` (WS31-15, option B) — and
 * replayed through `MuseAcpSession` on the shared Kiro fake-agent harness.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { client, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import type { StreamEvent } from '../../../../shared/streamEvents'
import { createFakeAcpAgent } from '../../kiro/__tests__/fakeAcpAgent'
import type { FixtureEntry } from '../../kiro/__tests__/fixtures'
import {
  CWD,
  createMuseHarness,
  entry,
  initializeEntries,
  openExchange,
  promptExchange,
  RECORDED_MODEL_IDS,
  SESSION_ID,
  sessionNewResult,
  until,
  update,
  type MuseHarness
} from './sessionHarness'
import {
  wireBranchMeta,
  wireMessageChunk,
  wireToolCall,
  wireToolCallUpdate,
  wireWorkflowMeta
} from './wireShapes'

/** Trimmed basic prompt: commands + branch info + usage + one reply chunk. */
function basicEntries(): FixtureEntry[] {
  return [
    ...initializeEntries(),
    ...openExchange('session/new', [
      update(SESSION_ID, {
        sessionUpdate: 'available_commands_update',
        availableCommands: [
          { name: 'compact', description: "Compact the conversation's context" },
          { name: 'plan', description: 'On an explicit planning request, return one concise plan' }
        ]
      })
    ]),
    ...promptExchange(3, [
      update(SESSION_ID, {
        _meta: wireBranchMeta('ws31/muse-critical'),
        sessionUpdate: 'session_info_update'
      }),
      update(SESSION_ID, { sessionUpdate: 'usage_update', size: 1007997, used: 34480 }),
      update(SESSION_ID, wireMessageChunk('OK'))
    ])
  ]
}

/** Trimmed load replay: transcript chunks arrive before the load result. */
function loadEntries(): FixtureEntry[] {
  const replay = [
    update(SESSION_ID, {
      _meta: wireBranchMeta('ws31/muse-critical'),
      sessionUpdate: 'session_info_update'
    }),
    update(SESSION_ID, {
      sessionUpdate: 'user_message_chunk',
      messageId: 'msg-0',
      content: { type: 'text', text: 'previous prompt' }
    }),
    update(SESSION_ID, wireMessageChunk('old reply', 'msg-0'))
  ]
  return [
    ...initializeEntries(),
    entry(
      'client',
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'session/load',
        params: { sessionId: SESSION_ID, cwd: CWD, mcpServers: [] }
      },
      0
    ),
    ...replay,
    entry(
      'agent',
      {
        id: 2,
        jsonrpc: '2.0',
        result: (() => {
          const r = sessionNewResult(SESSION_ID)
          delete r.sessionId
          return r
        })()
      },
      0
    ),
    ...promptExchange(3, [update(SESSION_ID, wireMessageChunk('OK', 'msg-2'))])
  ]
}

/**
 * Trimmed model-switch: session/new, then a recorded set_config_option step
 * (the fake agent only registers handlers for methods present in its steps).
 */
function modelSwitchEntries(target: string): FixtureEntry[] {
  const switched = sessionNewResult(SESSION_ID) as {
    configOptions: Array<Record<string, unknown>>
  }
  for (const opt of switched.configOptions) {
    if (opt.id === 'model') opt.currentValue = target
  }
  return [
    ...initializeEntries(),
    ...openExchange('session/new'),
    entry(
      'client',
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'session/set_config_option',
        params: { sessionId: SESSION_ID, configId: 'model', value: target }
      },
      0
    ),
    entry('agent', { id: 3, jsonrpc: '2.0', result: { configOptions: switched.configOptions } }, 0),
    ...promptExchange(4, [update(SESSION_ID, wireMessageChunk('OK', 'msg-3'))])
  ]
}

const harness = createMuseHarness
let current: MuseHarness | null = null
afterEach(async () => {
  current?.session.stopAll()
  await current?.session.whenIdle()
  current = null
})

describe('Muse 1.5.0 wire contract: initialize (inline)', () => {
  it('replays the recorded initialize handshake and pins its shape', async () => {
    const fake = createFakeAcpAgent({ fixture: initializeEntries() })
    const conn = client({ name: 'kleron-probe' }).connect(fake.clientStream)
    const result = await conn.agent.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'kleron-probe', version: '0.0.0' }
    })
    expect(result.protocolVersion).toBe(1)
    expect(result.agentInfo).toMatchObject({ name: 'muse', version: '1.5.0' })
    expect(result.agentCapabilities?.loadSession).toBe(true)
    expect(result.agentCapabilities?.mcpCapabilities).toMatchObject({ http: true, sse: false })
    expect(result.agentCapabilities?.promptCapabilities).toMatchObject({
      audio: false,
      embeddedContext: true,
      image: true
    })
    expect(result.agentCapabilities?.sessionCapabilities).toMatchObject({
      additionalDirectories: {},
      list: {},
      resume: {}
    })
    expect(result.authMethods?.map((m) => m.id)).toEqual(['muse-login'])
    await fake.connection.close()
  })
})

describe('Muse 1.5.0 wire contract: recorded session/new options (WS31-4 evidence)', () => {
  it('pins verbatim mode descriptions and the recorded model offer', () => {
    const result = sessionNewResult(SESSION_ID) as {
      configOptions: Array<{
        id: string
        currentValue: string
        options: Array<{ value: string; name: string; description?: string }>
      }>
    }
    const modeOpt = result.configOptions.find((o) => o.id === 'mode')
    expect(modeOpt?.currentValue).toBe('onRequest')
    expect(modeOpt?.options).toEqual([
      {
        value: 'allowAll',
        name: 'Allow all',
        description: 'Run every action without asking for approval'
      },
      {
        value: 'promptUnmatched',
        name: 'Ask before unmatched actions',
        description: 'Ask for approval when no permission rule covers the action'
      },
      {
        value: 'onRequest',
        name: 'Ask on request',
        description: 'Ask for approval only when the action requires it'
      },
      {
        value: 'denyUnmatched',
        name: 'Deny unmatched actions',
        description: 'Refuse any action no permission rule covers'
      }
    ])
    const modelOpt = result.configOptions.find((o) => o.id === 'model')
    expect(modelOpt?.options.map((o) => o.value)).toEqual([
      'muse-wonder-1.0',
      'muse-ember-1.1',
      'muse-ember-1.0',
      'muse-spark-1.3',
      'muse-spark-1.2'
    ])
    expect(modelOpt?.currentValue).toBe('muse-ember-1.1')
  })
})

describe('Muse 1.5.0 wire contract replay: basic prompt (inline)', () => {
  it('replays a trimmed basic prompt through MuseAcpSession', async () => {
    const h = (current = harness(basicEntries()))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(h.session.sendUser('ws31', 'ping')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })
})

describe('Muse 1.5.0 wire contract replay: load replay (inline)', () => {
  it('drops replayed transcript and completes a prompt after load', async () => {
    const h = (current = harness(loadEntries()))
    await h.session.start({ conversationId: 'ws31', cwd: CWD, resumeSessionId: SESSION_ID })
    expect(h.session.sendUser('ws31', 'ping')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
    const replayed = h.events.some(
      (e) => e.type === 'agent:reasoning' && (e.content ?? '').includes('old reply')
    )
    expect(replayed).toBe(false)
  })
})

describe('Muse 1.5.0 wire contract replay: model-switch (inline)', () => {
  it('sends the recorded non-default model through MuseAcpSession config sync', async () => {
    const target = RECORDED_MODEL_IDS.at(-1)
    expect(target).toBeTruthy()
    const h = (current = harness(modelSwitchEntries(target ?? '')))
    await h.session.start({
      conversationId: 'ws31',
      cwd: CWD,
      ...(target ? { model: target } : {})
    })
    await until(() =>
      h.spawned.some((s) =>
        s.fake.received.some(
          (r) =>
            r.method === 'session/set_config_option' &&
            (r.params as { configId?: string; value?: string }).configId === 'model' &&
            (r.params as { configId?: string; value?: string }).value === target
        )
      )
    )
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })
})

describe('Muse declared-MCP notice (WS31-19)', () => {
  const warningMessages = (events: StreamEvent[]): string[] =>
    events
      .filter((e) => e.type === 'agent:warning')
      .map((e) => (e as { message?: string }).message ?? '')

  it('warns once when a Kleron bridge was declared for the session', async () => {
    const h = (current = harness(basicEntries(), {
      attachMcp: async () => ({
        server: {
          type: 'http' as const,
          name: 'kleron',
          url: 'http://127.0.0.1:1/mcp/tok',
          headers: []
        },
        release: () => {}
      })
    }))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    const warnings = warningMessages(h.events).filter((m) =>
      m.includes('Kleron tools are unavailable in Muse sessions')
    )
    expect(warnings).toHaveLength(1)
  })

  it('stays silent when no bridge was declared (MCP off)', async () => {
    const h = (current = harness(basicEntries()))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(
      warningMessages(h.events).filter((m) => m.includes('Kleron tools are unavailable'))
    ).toEqual([])
  })

  it('does not repeat the MCP notice after an idle reap and reconnect', async () => {
    const h = (current = harness(basicEntries(), {
      idleTimeoutMs: () => 50,
      attachMcp: async () => ({
        server: {
          type: 'http' as const,
          name: 'kleron',
          url: 'http://127.0.0.1:1/mcp/tok',
          headers: []
        },
        release: () => {}
      })
    }))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    await until(() => h.logs.some((l) => l.event === 'idle-reap'))
    // Next user turn respawns the ACP process and re-opens the session.
    expect(h.session.sendUser('ws31', 'after idle reap')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)
    expect(h.spawned.length).toBeGreaterThanOrEqual(2)
    const warnings = warningMessages(h.events).filter((m) =>
      m.includes('Kleron tools are unavailable in Muse sessions')
    )
    expect(warnings).toHaveLength(1)
  })
})

/**
 * Workflow launch in the prompt exchange; the idle progress + completed
 * terminal are pushed by the test after the launching turn settles (the
 * Linux capture shape, WS31-11/12: no completion prose ever follows).
 */
function workflowIdleEntries(): FixtureEntry[] {
  return [
    ...initializeEntries(),
    ...openExchange('session/new'),
    ...promptExchange(3, [
      update(
        SESSION_ID,
        wireToolCall({
          toolCallId: 'run-1',
          kind: 'other',
          status: 'in_progress',
          title: 'Workflow trivial-return-one',
          _meta: wireWorkflowMeta()
        })
      ),
      update(SESSION_ID, wireMessageChunk('launched'))
    ])
  ]
}

/** Push one idle agent notification through the fake's wire, post-turn. */
function pushIdleUpdate(h: MuseHarness, updatePayload: Record<string, unknown>): void {
  const fake = h.spawned[h.spawned.length - 1]?.fake
  if (!fake) throw new Error('no spawned fake agent')
  fake.notifyUpdate('session/update', { sessionId: SESSION_ID, update: updatePayload })
}

describe('Muse idle workflow completion (WS31-12)', () => {
  it('surfaces the late terminal as its own completion turn while idle', async () => {
    const h = (current = harness(workflowIdleEntries()))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(h.session.sendUser('ws31', 'launch it')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)
    // Idle now: progress, then the completed terminal (capture shape).
    pushIdleUpdate(
      h,
      wireToolCallUpdate({
        toolCallId: 'run-1',
        kind: 'other',
        status: 'in_progress',
        title: 'Workflow trivial-return-one',
        _meta: wireWorkflowMeta({
          children: [{ id: 'main/workflow-agent/1', status: 'started' }]
        })
      })
    )
    pushIdleUpdate(
      h,
      wireToolCallUpdate({
        toolCallId: 'run-1',
        kind: 'other',
        status: 'completed',
        title: 'Workflow trivial-return-one',
        rawOutput: 'workflow result: 1',
        _meta: wireWorkflowMeta({ message: 'workflow result: 1' })
      })
    )
    await until(() => h.events.some((e) => e.type === 'agent:background-complete'))

    const at = (pred: (e: StreamEvent) => boolean): number => h.events.findIndex(pred)
    const firstTurnEnd = at((e) => e.type === 'turn:end')
    const started = at((e) => e.type === 'agent:task-started')
    const updated = at((e) => e.type === 'agent:task-updated')
    const lateResult = at(
      (e) => e.type === 'agent:tool-result' && (e as { callId?: string }).callId === 'run-1'
    )
    const done = at((e) => e.type === 'agent:task-done')
    const backgroundComplete = at((e) => e.type === 'agent:background-complete')
    const syntheticReasoning = h.events.findIndex(
      (e) =>
        e.type === 'agent:reasoning' &&
        ((e as { content?: string }).content ?? '').includes('Workflow trivial-return-one finished')
    )
    expect(started).toBeGreaterThan(-1)
    expect(started).toBeLessThan(firstTurnEnd)
    expect(updated).toBeGreaterThan(firstTurnEnd)
    expect(lateResult).toBeGreaterThan(firstTurnEnd)
    expect(done).toBeGreaterThan(lateResult)
    expect(backgroundComplete).toBeGreaterThan(done)
    expect(syntheticReasoning).toBe(-1) // No synthetic reasoning
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })

  it('handles unstamped background call settling while idle', async () => {
    const entries = [
      ...initializeEntries(),
      ...openExchange('session/new'),
      ...promptExchange(3, [
        update(
          SESSION_ID,
          wireToolCall({
            toolCallId: 'run-1',
            kind: 'other',
            status: 'in_progress',
            title: 'Background task',
            runInBackground: true
          })
        ),
        update(SESSION_ID, wireMessageChunk('launched'))
      ]),
      // Turn 2 hangs forever (no agent response entry) so the stall watchdog must trip.
      entry(
        'client',
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'session/prompt',
          params: { sessionId: SESSION_ID, prompt: [{ type: 'text', text: 'next prompt' }] }
        },
        0
      )
    ]
    const h = (current = harness(entries))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(h.session.sendUser('ws31', 'launch it')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)
    // Idle now: settle the background task.
    pushIdleUpdate(
      h,
      wireToolCallUpdate({
        toolCallId: 'run-1',
        kind: 'other',
        status: 'completed',
        title: 'Background task',
        rawOutput: 'background result'
      })
    )
    await until(() =>
      h.events.some(
        (e) => e.type === 'agent:tool-result' && (e as { callId?: string }).callId === 'run-1'
      )
    )

    const backgroundComplete = h.events.findIndex((e) => e.type === 'agent:background-complete')
    expect(backgroundComplete).toBe(-1) // No background complete
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })

  it('handles stamped background call failed variant & non-terminal progress', async () => {
    const entries = [
      ...initializeEntries(),
      ...openExchange('session/new'),
      ...promptExchange(3, [
        update(
          SESSION_ID,
          wireToolCall({
            toolCallId: 'run-1',
            kind: 'other',
            status: 'in_progress',
            title: 'Workflow task',
            _meta: wireWorkflowMeta({ workflowRunId: 'wf-1' })
          })
        ),
        update(SESSION_ID, wireMessageChunk('launched'))
      ]),
      // Turn 2 hangs forever (no agent response entry) so the stall watchdog must trip.
      entry(
        'client',
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'session/prompt',
          params: { sessionId: SESSION_ID, prompt: [{ type: 'text', text: 'next prompt' }] }
        },
        0
      )
    ]
    const h = (current = harness(entries))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(h.session.sendUser('ws31', 'launch it')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)
    // Idle now: non-terminal progress update.
    pushIdleUpdate(
      h,
      wireToolCallUpdate({
        toolCallId: 'run-1',
        kind: 'other',
        status: 'in_progress',
        title: 'Workflow task',
        _meta: wireWorkflowMeta({
          workflowRunId: 'wf-1',
          children: [{ status: 'running' }, { status: 'completed' }]
        })
      })
    )
    await until(() => h.events.some((e) => e.type === 'agent:task-updated'))
    // Non-terminal progress while idle must NOT emit agent:background-complete.
    expect(h.events.some((e) => e.type === 'agent:background-complete')).toBe(false)

    // Then terminal failure.
    pushIdleUpdate(
      h,
      wireToolCallUpdate({
        toolCallId: 'run-1',
        kind: 'other',
        status: 'failed',
        title: 'Workflow task',
        rawOutput: 'failed'
      })
    )
    await until(() =>
      h.events.some(
        (e) =>
          e.type === 'agent:tool-result' &&
          (e as { callId?: string }).callId === 'run-1' &&
          (e as { isError?: boolean }).isError === true
      )
    )

    const backgroundComplete = h.events.findIndex((e) => e.type === 'agent:background-complete')
    expect(backgroundComplete).toBeGreaterThan(-1)
    expect((h.events[backgroundComplete] as { content?: string }).content).toContain('failed')
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })

  it('handles completion during active Turn 2', async () => {
    const entries = [
      ...initializeEntries(),
      ...openExchange('session/new'),
      ...promptExchange(3, [
        update(
          SESSION_ID,
          wireToolCall({
            toolCallId: 'run-1',
            kind: 'other',
            status: 'in_progress',
            title: 'Workflow task',
            _meta: wireWorkflowMeta({ workflowRunId: 'wf-1' })
          })
        ),
        update(SESSION_ID, wireMessageChunk('launched'))
      ]),
      // Turn 2 hangs forever (no agent response entry) so the stall watchdog must trip.
      entry(
        'client',
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'session/prompt',
          params: { sessionId: SESSION_ID, prompt: [{ type: 'text', text: 'next prompt' }] }
        },
        0
      )
    ]
    const h = (current = harness(entries))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(h.session.sendUser('ws31', 'launch it')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)

    // Start Turn 2 without responding to Turn 1 prompt
    const turn2Promise = h.session.sendUser('ws31', 'next prompt')
    // Idle now: settle the background task while Turn 2 is in flight.
    pushIdleUpdate(
      h,
      wireToolCallUpdate({
        toolCallId: 'run-1',
        kind: 'other',
        status: 'completed',
        title: 'Workflow task',
        rawOutput: 'result'
      })
    )
    await until(() =>
      h.events.some(
        (e) => e.type === 'agent:tool-result' && (e as { callId?: string }).callId === 'run-1'
      )
    )

    // Complete Turn 2
    await turn2Promise

    const backgroundComplete = h.events.findIndex((e) => e.type === 'agent:background-complete')
    expect(backgroundComplete).toBe(-1) // No background complete injected into Turn 2
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })

  it('idle timer respects preserved live background calls', async () => {
    const entries = [
      ...initializeEntries(),
      ...openExchange('session/new'),
      ...promptExchange(3, [
        update(
          SESSION_ID,
          wireToolCall({
            toolCallId: 'run-1',
            kind: 'other',
            status: 'in_progress',
            title: 'Background task',
            _meta: wireWorkflowMeta({ workflowRunId: 'wf-1' })
          })
        ),
        update(SESSION_ID, wireMessageChunk('launched'))
      ]),
      // Turn 2 hangs forever (no agent response entry) so the stall watchdog must trip.
      entry(
        'client',
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'session/prompt',
          params: { sessionId: SESSION_ID, prompt: [{ type: 'text', text: 'next prompt' }] }
        },
        0
      )
    ]
    const h = (current = harness(entries, {
      idleTimeoutMs: () => 80
    }))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(h.session.sendUser('ws31', 'launch it')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)

    // Wait longer than idle timeout
    await new Promise((resolve) => setTimeout(resolve, 140))

    // Should not have been reaped yet
    const logsBefore = h.logs.filter((l) => l.event === 'idle-reap')
    expect(logsBefore).toHaveLength(0)

    // Now settle the background task
    pushIdleUpdate(
      h,
      wireToolCallUpdate({
        toolCallId: 'run-1',
        kind: 'other',
        status: 'completed',
        title: 'Background task',
        rawOutput: 'result'
      })
    )
    await until(() =>
      h.events.some(
        (e) => e.type === 'agent:tool-result' && (e as { callId?: string }).callId === 'run-1'
      )
    )

    // Wait past idle timeout again
    await new Promise((resolve) => setTimeout(resolve, 100))

    // Should now be reaped
    const logsAfter = h.logs.filter((l) => l.event === 'idle-reap')
    expect(logsAfter).toHaveLength(1)
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })

  it('stall watchdog still fires on Turn 2 while a Turn 1 background call is preserved', async () => {
    const entries = [
      ...initializeEntries(),
      ...openExchange('session/new'),
      ...promptExchange(3, [
        update(
          SESSION_ID,
          wireToolCall({
            toolCallId: 'run-1',
            kind: 'other',
            status: 'in_progress',
            title: 'Background task',
            _meta: wireWorkflowMeta({ workflowRunId: 'wf-1' })
          })
        ),
        update(SESSION_ID, wireMessageChunk('launched'))
      ]),
      // Turn 2 hangs forever (no agent response entry) so the stall watchdog must trip.
      entry(
        'client',
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'session/prompt',
          params: { sessionId: SESSION_ID, prompt: [{ type: 'text', text: 'next prompt' }] }
        },
        0
      )
    ]
    const h = (current = harness(entries, {
      turnTimeoutMs: () => 120,
      suspendTimeoutDuringTools: () => true,
      cancelGraceMs: 50,
      watchdogTickMs: 25
    }))
    await h.session.start({ conversationId: 'ws31', cwd: CWD })
    expect(h.session.sendUser('ws31', 'launch it')).toBe(true)
    await until(() => h.turnEnds('ws31') === 1)

    // Start Turn 2: fake agent has no promptExchange for Turn 2, so it hangs
    expect(h.session.sendUser('ws31', 'next prompt')).toBe(true)

    // Stall watchdog must still fire on Turn 2 despite Turn 1's preserved background call
    await until(() =>
      h.warnings('ws31').some((w) => (w.message ?? '').includes('made no progress'))
    )
    expect(h.events.filter((e) => e.type === 'agent:error')).toEqual([])
  })
})
