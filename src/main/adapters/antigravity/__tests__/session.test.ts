// @vitest-environment node
//
// Covers two things: (1) a regression guard that 'auto-allow' turns still
// reuse the single no-handler AntigravityCascadeProtocol instance byte-for-
// byte -- the default, and until now the ONLY live-run configuration; and
// (2) the new interaction-handler wiring (buildInteractionHandler) that
// answers a `permission`-kind WAITING step via the Kleron MCP broker, proven
// live against a real server 2026-09-16 (see PROTOCOL.md). The Cascade
// client/protocol layer is mocked throughout -- this never talks to a real
// server. `kleronMcpInteractionBroker` is the real singleton (cheap, already
// unit-tested on its own) so the broker integration itself is exercised, not
// re-mocked away.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CascadeInteractionHandler, CascadeProtocolEvent } from '../AntigravityCascadeProtocol'
import type { CascadeStep } from '../AntigravityCascadeClient'

const { protocolCtor, clientCtor, protocolInstances, clientInstances, nextRunEvents } = vi.hoisted(
  () => {
    const protocolInstances: Array<{
      opts: { interactionHandler?: CascadeInteractionHandler }
      run: ReturnType<typeof vi.fn>
      resume: ReturnType<typeof vi.fn>
    }> = []
    const clientInstances: Array<{
      ensureCascade: ReturnType<typeof vi.fn>
      cancelInvocation: ReturnType<typeof vi.fn>
      getCascadeTrajectorySteps: ReturnType<typeof vi.fn>
    }> = []
    // One factory per expected run()/resume() call, consumed FIFO in call
    // order (a turn's first leg always calls run(), every later leg --
    // reached by parking then seeing new steps -- calls resume()). A test
    // that doesn't care what a given leg does leaves this empty for it --
    // that leg then yields a single 'complete' event, same as the trivial
    // default.
    const nextRunEvents: Array<() => AsyncGenerator<CascadeProtocolEvent>> = []
    async function* defaultGen(): AsyncGenerator<CascadeProtocolEvent> {
      yield { type: 'complete', cursor: 0 }
    }

    const clientCtor = vi.fn(() => {
      const inst = {
        ensureCascade: vi
          .fn()
          .mockImplementation(async (params?: { persistedCascadeId?: string }) => ({
            cascadeId: params?.persistedCascadeId ?? 'cascade-1',
            resumed: !!params?.persistedCascadeId
          })),
        cancelInvocation: vi.fn().mockResolvedValue(undefined),
        // Empty by default -- a park's watcher loop keeps polling until a
        // test arms a non-empty response (or the max-wait deadline gives up).
        getCascadeTrajectorySteps: vi.fn().mockResolvedValue({ steps: [] })
      }
      clientInstances.push(inst)
      return inst
    })

    const protocolCtor = vi.fn((opts: { interactionHandler?: CascadeInteractionHandler }) => {
      const nextGen = (): AsyncGenerator<CascadeProtocolEvent> => {
        const factory = nextRunEvents.shift()
        return factory ? factory() : defaultGen()
      }
      const inst = {
        opts,
        run: vi.fn(nextGen),
        resume: vi.fn(nextGen)
      }
      protocolInstances.push(inst)
      return inst
    })

    return { protocolCtor, clientCtor, protocolInstances, clientInstances, nextRunEvents }
  }
)

vi.mock('../AntigravityCascadeClient', () => ({ AntigravityCascadeClient: clientCtor }))
vi.mock('../AntigravityCascadeProtocol', () => ({ AntigravityCascadeProtocol: protocolCtor }))

vi.mock('../../../services/SettingsService', () => ({
  settingsService: { get: vi.fn() }
}))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: { issueSession: vi.fn(), revoke: vi.fn(), revokeByConversation: vi.fn() }
}))

import { settingsService } from '../../../services/SettingsService'
import { broadcast } from '../../../services/windowBroadcast'
import { kleronMcpInteractionBroker } from '../../../services/KleronMcpInteractionBroker'
import { AntigravitySession } from '../session'

const SETTINGS: Record<string, unknown> = {
  'agents.mcp.enabled': false, // no real KleronMcpService session issuance needed for these tests
  'chat.claudeSessionIdleTimeoutMinutes': 60,
  'antigravity.turnTimeoutMs': 120_000,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'antigravity.overrideIdeVersion': '',
  'antigravity.backgroundWaitMaxSeconds': 900
}

type BroadcastCall = [string, unknown]

function broadcastCalls(): BroadcastCall[] {
  return vi.mocked(broadcast).mock.calls as unknown as BroadcastCall[]
}

function permissionRequestCards(): Array<{
  requestId: string
  toolName: string
  toolInput: unknown
}> {
  const out: Array<{ requestId: string; toolName: string; toolInput: unknown }> = []
  for (const [channel, payload] of broadcastCalls()) {
    if (channel !== 'parser:event') continue
    for (const ev of payload as Array<{
      type: string
      permission?: { requestId: string; toolName: string; toolInput: unknown }
    }>) {
      if (ev.type === 'agent:permission-request' && ev.permission) out.push(ev.permission)
    }
  }
  return out
}

/** Waits for a `parser:event` broadcast whose batch contains an event of `type`. */
async function waitForEventType(type: string): Promise<void> {
  await vi.waitFor(() => {
    const hit = broadcastCalls().some(
      ([channel, payload]) =>
        channel === 'parser:event' &&
        (payload as Array<{ type: string }>).some((e) => e.type === type)
    )
    if (!hit) throw new Error(`no ${type} broadcast yet`)
  })
}

/** All `parser:event` payloads flattened into one array, in broadcast order. */
function parserEvents(): Array<{ type: string; [key: string]: unknown }> {
  return broadcastCalls()
    .filter(([channel]) => channel === 'parser:event')
    .flatMap(([, payload]) => payload as Array<{ type: string; [key: string]: unknown }>)
}

/** Waits until at least `n` broadcasts of `type` have landed -- unlike
 *  `waitForEventType`, doesn't pass trivially on a SECOND occurrence. */
async function waitForEventCount(type: string, n: number): Promise<void> {
  await vi.waitFor(() => {
    const count = parserEvents().filter((e) => e.type === type).length
    if (count < n) throw new Error(`only ${count} ${type} broadcast(s) so far, want ${n}`)
  })
}

function waitingPermissionStep(commandLine: string): CascadeStep {
  return {
    type: 'CORTEX_STEP_TYPE_GENERIC',
    status: 'CORTEX_STEP_STATUS_WAITING',
    metadata: { toolCall: { id: 'call_1', name: 'run_command' } },
    requestedInteraction: {
      permission: { resource: { action: 'command', target: commandLine } }
    },
    generic: { args: { CommandLine: commandLine } }
  }
}

describe('AntigravitySession -- interaction-mode wiring', () => {
  beforeEach(() => {
    vi.mocked(settingsService.get).mockImplementation(
      ((key: string) => SETTINGS[key]) as typeof settingsService.get
    )
    kleronMcpInteractionBroker.cancelAll('test reset')
  })

  afterEach(() => {
    vi.clearAllMocks()
    protocolInstances.length = 0
    nextRunEvents.length = 0
  })

  it('auto-allow (default): reuses the single no-handler protocol instance across turns, unchanged from before', async () => {
    const session = new AntigravitySession()
    const protocolCallsAtConstruction = protocolCtor.mock.calls.length

    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    session.sendUser('c1', 'first turn')
    await waitForEventType('turn:end')

    // No fresh AntigravityCascadeProtocol was constructed for the turn -- the
    // shared, no-handler instance from the class constructor was reused.
    expect(protocolCtor.mock.calls.length).toBe(protocolCallsAtConstruction)

    const shared = protocolInstances[protocolInstances.length - 1]
    expect(shared.run).toHaveBeenCalledWith(
      expect.objectContaining({ interactionMode: 'auto-allow' })
    )
    expect(shared.opts.interactionHandler).toBeUndefined()
  })

  it('setPermissionMode: acceptEdits/bypassPermissions stay auto-allow, default/plan switch to ask; unknown conversation is rejected', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    expect(session.setPermissionMode('does-not-exist', 'default')).toBe(false)
    expect(session.setPermissionMode('c1', 'acceptEdits')).toBe(true)
    expect(session.setPermissionMode('c1', 'bypassPermissions')).toBe(true)
    expect(session.setPermissionMode('c1', 'default')).toBe(true)
    expect(session.setPermissionMode('c1', 'plan')).toBe(true)

    // Observable effect: a turn sent right after 'plan' constructs a fresh,
    // handler-bearing protocol instance (ask mode), not the shared one.
    const protocolCallsBeforeTurn = protocolCtor.mock.calls.length
    session.sendUser('c1', 'go')
    await waitForEventType('turn:end')

    expect(protocolCtor.mock.calls.length).toBe(protocolCallsBeforeTurn + 1)
    const askInstance = protocolInstances[protocolInstances.length - 1]
    expect(askInstance.opts.interactionHandler).toBeInstanceOf(Function)
    expect(askInstance.run).toHaveBeenCalledWith(
      expect.objectContaining({
        interactionMode: 'ask',
        userInteractionTimeoutSeconds: 30 * 60 + 30
      })
    )
  })

  it('interaction handler: joins a permission WAITING step to the already-announced tool_call, emits a card, and resolves allow', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    session.setPermissionMode('c1', 'default')

    // Queued BEFORE sendUser() so it backs THIS turn's run() call: announce
    // the tool_call (populating runTurn()'s pendingCalls with clean, already-
    // parsed args) then complete. The handler itself is invoked afterward,
    // directly -- decoupled from simulating the actual WAITING poll loop,
    // which cascadeProtocol.test.ts already covers.
    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield {
        type: 'tool_call',
        id: 'call_1',
        name: 'run_command',
        args: { CommandLine: 'echo probe-command-test' }
      }
      yield { type: 'complete', cursor: 1 }
    })
    session.sendUser('c1', 'run a command')
    await waitForEventType('turn:end')

    const handler = protocolInstances[protocolInstances.length - 1].opts
      .interactionHandler as CascadeInteractionHandler
    expect(handler).toBeInstanceOf(Function)

    const decisionPromise = handler({
      cascadeId: 'cascade-1',
      trajectoryId: 'traj-1',
      stepIndex: 2,
      kind: 'permission',
      requestedInteraction: {
        permission: { resource: { action: 'command', target: 'echo probe-command-test' } }
      },
      step: waitingPermissionStep('echo probe-command-test')
    })

    // The permission card was emitted synchronously (before the handler's
    // first await), so it's already observable without waiting.
    const [card] = permissionRequestCards().slice(-1)
    expect(card.toolName).toBe('run_command')
    // Joined against pendingCalls' clean args, not the WAITING step's own
    // stringified generic.args.
    expect(card.toolInput).toEqual({ CommandLine: 'echo probe-command-test' })

    expect(
      kleronMcpInteractionBroker.resolve({ requestId: card.requestId, behavior: 'allow' })
    ).toBe('delivered')
    await expect(decisionPromise).resolves.toEqual({ permission: { allow: true } })
  })

  it('interaction handler: a deny decision carries the reason through as userDenyInstruction', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c2', cwd: '', model: 'gemini-3.7-flash-high' })
    session.setPermissionMode('c2', 'default')
    session.sendUser('c2', 'run a command')
    await waitForEventType('turn:end')

    const handler = protocolInstances[protocolInstances.length - 1].opts
      .interactionHandler as CascadeInteractionHandler

    const decisionPromise = handler({
      cascadeId: 'cascade-1',
      trajectoryId: 'traj-2',
      stepIndex: 3,
      kind: 'permission',
      requestedInteraction: {
        permission: { resource: { action: 'command', target: 'rm -rf /' } }
      },
      step: waitingPermissionStep('rm -rf /')
    })

    const [card] = permissionRequestCards().slice(-1)
    kleronMcpInteractionBroker.resolve({
      requestId: card.requestId,
      behavior: 'deny',
      message: 'The user declined this command.'
    })

    await expect(decisionPromise).resolves.toEqual({
      permission: { allow: false, userDenyInstruction: 'The user declined this command.' }
    })
  })

  it('interaction handler: declines (returns null, no card) for any kind other than permission', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c3', cwd: '', model: 'gemini-3.7-flash-high' })
    session.setPermissionMode('c3', 'default')
    session.sendUser('c3', 'ask a question')
    await waitForEventType('turn:end')

    const handler = protocolInstances[protocolInstances.length - 1].opts
      .interactionHandler as CascadeInteractionHandler
    const cardsBefore = permissionRequestCards().length

    const decision = await handler({
      cascadeId: 'cascade-1',
      trajectoryId: 'traj-3',
      stepIndex: 4,
      kind: 'askQuestion',
      requestedInteraction: { askQuestion: {} },
      step: { type: 'CORTEX_STEP_TYPE_GENERIC', status: 'CORTEX_STEP_STATUS_WAITING' }
    })

    expect(decision).toBeNull()
    // No permission card was emitted, and the broker was never touched.
    expect(permissionRequestCards().length).toBe(cardsBefore)
    expect(kleronMcpInteractionBroker.hasPendingFor('c3')).toBe(false)
  })

  it('respondToPermission always returns false -- native interactions resolve via the broker in claudeStreamIpc, never here', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c4', cwd: '', model: 'gemini-3.7-flash-high' })
    expect(session.respondToPermission()).toBe(false)
  })
})

// Covers the bug fix: a turn used to end the moment the model produced a
// PLANNER_RESPONSE with no tool calls, even when a `schedule` timer, a
// backgrounded `run_command`, or a native `invoke_subagent` child was still
// working -- nothing ever polled the cascade again, so everything after the
// first "waiting" reply was lost. `AntigravityCascadeProtocol` is mocked at
// the `run()`/`resume()` event level (its own poll-loop/mapping behaviour is
// cascadeProtocol.test.ts's job); this only exercises the session's
// park/resume orchestration -- `outstanding`, `turn:waiting`, the plain-poll
// watcher, and the interrupt/sendUser/max-wait exits from it.
describe('AntigravitySession -- background tasks and self-resuming turns', () => {
  beforeEach(() => {
    vi.mocked(settingsService.get).mockImplementation(
      ((key: string) => SETTINGS[key]) as typeof settingsService.get
    )
    kleronMcpInteractionBroker.cancelAll('test reset')
  })

  afterEach(() => {
    vi.clearAllMocks()
    protocolInstances.length = 0
    clientInstances.length = 0
    nextRunEvents.length = 0
  })

  /** Override one or more settings for a single test, keeping the rest of `SETTINGS`. */
  function settingsWith(overrides: Record<string, unknown>): void {
    const merged = { ...SETTINGS, ...overrides }
    vi.mocked(settingsService.get).mockImplementation(
      ((key: string) => merged[key]) as typeof settingsService.get
    )
  }

  it('no outstanding background tasks: behaves exactly as before -- turn:end only, no turn:waiting', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: 'Done, nothing pending.' }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'go')
    await waitForEventType('turn:end')

    expect(parserEvents().some((e) => e.type === 'turn:waiting')).toBe(false)
  })

  it('antigravity.backgroundWaitMaxSeconds = 0: never parks even with an outstanding task', async () => {
    settingsWith({ 'antigravity.backgroundWaitMaxSeconds': 0 })
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 3 }
    })

    session.sendUser('c1', 'go')
    await waitForEventType('turn:end')

    expect(parserEvents().some((e) => e.type === 'turn:waiting')).toBe(false)
  })

  it('parks on a backgrounded command/timer, resumes cleanly once it reports back, and emits matching task-started/task-done', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* () {
      yield { type: 'tool_call', id: 'call_sched', name: 'schedule', args: { DurationSeconds: 60 } }
      yield {
        type: 'tool_result',
        id: 'call_sched',
        name: 'schedule',
        result: 'Tool is running as a background task with task id: cascade-1/task-74'
      }
      yield {
        type: 'background_task_started',
        taskId: 'cascade-1/task-74',
        toolCallId: 'call_sched',
        toolName: 'schedule',
        description: 'Timer: 60s'
      }
      yield { type: 'text', content: 'Subagents are active. Waiting…' }
      yield { type: 'complete', cursor: 5 }
    })

    session.sendUser('c1', 'go')
    await waitForEventType('turn:waiting')

    const started = parserEvents().find((e) => e.type === 'agent:task-started')
    expect(started?.backgroundTask).toMatchObject({
      id: 'cascade-1/task-74',
      toolUseId: 'call_sched',
      status: 'running'
    })
    const waiting = parserEvents().find((e) => e.type === 'turn:waiting')
    expect(waiting).toMatchObject({ pendingTaskCount: 1 })
    expect((waiting?.pendingTasks as Array<{ id: string }>)[0].id).toBe('cascade-1/task-74')
    expect(parserEvents().some((e) => e.type === 'turn:end')).toBe(false)

    // Arm the resumed leg's events BEFORE the watcher's next poll finds new
    // steps -- the poller runs every 5ms, and queuing them in the other
    // order risks the poll draining the FIFO into a bare default 'complete'
    // (with outstanding still populated, re-parking instead of resuming).
    nextRunEvents.push(async function* () {
      yield {
        type: 'system_message',
        sender: 'cascade-1/task-74',
        content: 'The command exited with code 0.'
      }
      yield { type: 'text', content: 'All good, done.' }
      yield { type: 'complete', cursor: 8 }
    })
    clientInstances[0].getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [{}] })

    await waitForEventCount('turn:start', 2)
    await waitForEventType('turn:end')

    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'cascade-1/task-74', status: 'done' })
    expect(parserEvents().filter((e) => e.type === 'turn:end')).toHaveLength(1)
  })

  it('parks on a spawned native subagent and resolves it with subagent.result once it reports back', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* () {
      yield {
        type: 'tool_call',
        id: 'call_sub',
        name: 'invoke_subagent',
        args: {
          Subagents: [
            { Role: 'DRY Reviewer', Prompt: 'Review the diff.', Model: 'gemini-3.7-flash-high' }
          ]
        }
      }
      yield { type: 'tool_result', id: 'call_sub', name: 'invoke_subagent', result: '{}' }
      yield {
        type: 'subagents_spawned',
        toolCallId: 'call_sub',
        children: [{ conversationId: 'child-1' }]
      }
      yield { type: 'complete', cursor: 4 }
    })

    session.sendUser('c1', 'delegate this')
    await waitForEventType('turn:waiting')

    const started = parserEvents().find((e) => e.type === 'agent:task-started')
    expect(started?.backgroundTask).toMatchObject({
      id: 'child-1',
      toolUseId: 'call_sub',
      taskType: 'subagent',
      label: 'DRY Reviewer'
    })
    expect((started?.backgroundTask as { subagent?: { prompt?: string } }).subagent?.prompt).toBe(
      'Review the diff.'
    )

    nextRunEvents.push(async function* () {
      yield { type: 'system_message', sender: 'child-1', content: 'Reviewed: looks fine.' }
      yield { type: 'complete', cursor: 6 }
    })
    clientInstances[0].getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [{}] })

    await waitForEventCount('turn:start', 2)
    await waitForEventType('turn:end')

    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'child-1', status: 'done' })
    expect((done?.backgroundTask as { subagent?: { result?: string } }).subagent?.result).toBe(
      'Reviewed: looks fine.'
    )
  })

  it('interrupt() while parked: stops the watcher, cancels server-side, clears outstanding as abandoned, and closes with turn:end "interrupted"', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'go')
    await waitForEventType('turn:waiting')

    session.interrupt('c1')
    await waitForEventType('turn:end')

    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'task-1', status: 'abandoned' })
    const turnEnds = parserEvents().filter((e) => e.type === 'turn:end')
    expect(turnEnds).toHaveLength(1)
    expect(turnEnds[0].message).toBe('interrupted')
    expect(clientInstances[0].cancelInvocation).toHaveBeenCalledWith('cascade-1')
  })

  it('stop() while parked: cancels server-side and clears outstanding as abandoned, not failed', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'go')
    await waitForEventType('turn:waiting')

    // A healthy long-running dev server that never reports back must not be
    // relabeled "failed" just because Kleron stopped tracking it on stop().
    session.stop('c1')
    await waitForEventType('agent:task-done')

    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'task-1', status: 'abandoned' })
    expect(clientInstances[0].cancelInvocation).toHaveBeenCalledWith('cascade-1')
  })

  it('sendUser() while parked: accepted without a server-side cancel, restarts a fresh turn, and outstanding survives to clear later', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'first')
    await waitForEventType('turn:waiting')

    nextRunEvents.push(async function* () {
      yield { type: 'system_message', sender: 'task-1', content: 'finished after restart' }
      yield { type: 'text', content: 'second turn reply' }
      yield { type: 'complete', cursor: 4 }
    })
    const accepted = session.sendUser('c1', 'second, while parked')
    expect(accepted).toBe(true)

    await waitForEventCount('turn:start', 2)
    await waitForEventType('turn:end')

    expect(clientInstances[0].cancelInvocation).not.toHaveBeenCalled()
    expect(parserEvents().filter((e) => e.type === 'turn:end')).toHaveLength(1)
    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'task-1', status: 'done' })
  })

  it('sendUser() while an interrupted turn is still unwinding: accepted, queued behind it, and only the new turn closes the bubble', async () => {
    // Live 2026-09-22: interrupt at T, sendUser at T+231ms while driveTurn()
    // was still settling -> rejected 'turn-in-flight', and the OLD turn's
    // turn:end "interrupted" then closed the renderer's fresh bubble as
    // "Agent completed with no text output."
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: 'working on the first thing' }
      // Slow unwind: the leg keeps the turn in flight for a while after abort.
      await new Promise((r) => setTimeout(r, 40))
      yield { type: 'complete', cursor: 1 }
    })
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: 'second reply' }
      yield { type: 'complete', cursor: 3 }
    })

    session.sendUser('c1', 'first')
    await waitForEventType('turn:start')

    session.interrupt('c1')
    // Synchronously after interrupt: the old controller is aborted but not
    // yet cleared -- exactly the window that used to reject.
    const accepted = session.sendUser('c1', 'second, right after Stop')
    expect(accepted).toBe(true)
    // A third send in the same window must not chain another start.
    expect(session.sendUser('c1', 'third')).toBe(false)

    await waitForEventCount('turn:start', 2)
    await waitForEventType('turn:end')

    const turnEnds = parserEvents().filter((e) => e.type === 'turn:end')
    expect(turnEnds).toHaveLength(1)
    expect(turnEnds[0].message).not.toBe('interrupted')
    expect(
      parserEvents().some((e) => e.type === 'agent:reasoning' && e.content === 'second reply')
    ).toBe(true)
    expect(clientInstances[0].cancelInvocation).toHaveBeenCalledWith('cascade-1')
  })

  it('gives up quietly once backgroundWaitMaxSeconds elapses: outstanding tasks marked abandoned, turn:end, no server-side cancel', async () => {
    settingsWith({ 'antigravity.backgroundWaitMaxSeconds': 0.02 })
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'go')
    await waitForEventType('turn:waiting')
    await waitForEventType('turn:end')

    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'task-1', status: 'abandoned' })
    expect(clientInstances[0].cancelInvocation).not.toHaveBeenCalled()
  })

  it('a task already older than the wait (a daemon) never parks the turn', async () => {
    settingsWith({ 'antigravity.backgroundWaitMaxSeconds': 0.02 })
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'dev-server',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      await new Promise((resolve) => setTimeout(resolve, 40))
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'go')
    await waitForEventType('turn:end')

    expect(parserEvents().some((e) => e.type === 'turn:waiting')).toBe(false)
    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'dev-server', status: 'abandoned' })
  })

  it('startTurn: does not run a turn if session was stopped while send was queued', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 2 }
    })
    session.sendUser('c1', 'first')
    await waitForEventType('turn:waiting')

    // While parked, queue a second send:
    session.sendUser('c1', 'second')
    // Stop the session before the queued turn can run:
    session.stop('c1')

    await new Promise((resolve) => setTimeout(resolve, 30))
    // The second turn must not have executed turn:start
    const turnStarts = parserEvents().filter((e) => e.type === 'turn:start')
    expect(turnStarts).toHaveLength(1)
  })

  it('handleProtocolEvent: non-fatal error emits agent:reasoning without agent:error', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* () {
      yield { type: 'error', error: 'Recoverable server advisory', fatal: false }
      yield { type: 'text', content: 'Turn continued' }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'test')
    await waitForEventType('turn:end')

    const errors = parserEvents().filter((e) => e.type === 'agent:error')
    expect(errors).toHaveLength(0)
    const reasoning = parserEvents().find(
      (e) =>
        e.type === 'agent:reasoning' &&
        (e as { content?: string }).content === 'Recoverable server advisory'
    )
    expect(reasoning).toBeDefined()
  })

  it('handleProtocolEvent: fatal error emits agent:error and abandons outstanding tasks', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'bg-1',
        toolCallId: 'c1',
        toolName: 'run_command'
      }
      yield { type: 'error', error: 'Unrecoverable transport failure', fatal: true }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'test')
    await waitForEventType('turn:end')

    const errors = parserEvents().filter((e) => e.type === 'agent:error')
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toBe('Unrecoverable transport failure')
    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'bg-1', status: 'abandoned' })
  })

  it('waitForBackgroundTasks: abandons outstanding tasks and gives up after 5 consecutive poll errors', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'task-park',
        toolCallId: 'c1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 2 }
    })

    clientInstances[0].getCascadeTrajectorySteps.mockRejectedValue(new Error('connection reset'))

    session.sendUser('c1', 'go')
    await waitForEventType('turn:waiting')
    await waitForEventType('turn:end')

    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'task-park', status: 'abandoned' })
    expect(clientInstances[0].getCascadeTrajectorySteps).toHaveBeenCalledTimes(5)
  })

  it('driveTurn: abandons prior outstanding tasks if subsequent turn fails to resume cascade', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* () {
      yield {
        type: 'background_task_started',
        taskId: 'old-task',
        toolCallId: 'c1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 2 }
    })
    session.sendUser('c1', 'turn 1')
    await waitForEventType('turn:waiting')

    // Simulate server respawn on turn 2 where persistedCascadeId cannot be loaded
    clientInstances[0].ensureCascade.mockResolvedValueOnce({
      cascadeId: 'cascade-2-new',
      resumed: false
    })
    nextRunEvents.push(async function* () {
      yield { type: 'text', content: 'new trajectory' }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'turn 2')
    await waitForEventType('turn:end')

    const done = parserEvents().find((e) => e.type === 'agent:task-done')
    expect(done?.backgroundTask).toMatchObject({ id: 'old-task', status: 'abandoned' })
  })
})
