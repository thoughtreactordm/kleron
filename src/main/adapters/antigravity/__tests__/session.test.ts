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

const { protocolCtor, clientCtor, protocolInstances, nextRunEvents } = vi.hoisted(() => {
  const protocolInstances: Array<{
    opts: { interactionHandler?: CascadeInteractionHandler }
    run: ReturnType<typeof vi.fn>
  }> = []
  // One factory per expected run() call, consumed FIFO. A test that doesn't
  // care what the turn does leaves this empty -- run() then yields a single
  // 'complete' event, same as the trivial default.
  const nextRunEvents: Array<() => AsyncGenerator<CascadeProtocolEvent>> = []
  async function* defaultGen(): AsyncGenerator<CascadeProtocolEvent> {
    yield { type: 'complete' }
  }

  const clientCtor = vi.fn(() => ({
    ensureCascade: vi.fn().mockResolvedValue({ cascadeId: 'cascade-1', resumed: false }),
    cancelInvocation: vi.fn().mockResolvedValue(undefined)
  }))

  const protocolCtor = vi.fn((opts: { interactionHandler?: CascadeInteractionHandler }) => {
    const inst = {
      opts,
      run: vi.fn(() => {
        const factory = nextRunEvents.shift()
        return factory ? factory() : defaultGen()
      })
    }
    protocolInstances.push(inst)
    return inst
  })

  return { protocolCtor, clientCtor, protocolInstances, nextRunEvents }
})

vi.mock('../AntigravityCascadeClient', () => ({ AntigravityCascadeClient: clientCtor }))
vi.mock('../AntigravityCascadeProtocol', () => ({ AntigravityCascadeProtocol: protocolCtor }))

vi.mock('../../../services/SettingsService', () => ({
  settingsService: { get: vi.fn() }
}))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: { issueSession: vi.fn(), revoke: vi.fn() }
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
  'antigravity.overrideIdeVersion': ''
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
      expect.objectContaining({ interactionMode: 'ask', userInteractionTimeoutSeconds: 30 * 60 })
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
      yield { type: 'complete' }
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
