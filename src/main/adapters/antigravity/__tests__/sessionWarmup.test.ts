// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CascadeInteractionHandler, CascadeProtocolEvent } from '../AntigravityCascadeProtocol'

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
      sendUserCascadeMessage: ReturnType<typeof vi.fn>
      getCascadeTrajectorySteps: ReturnType<typeof vi.fn>
    }> = []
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
        sendUserCascadeMessage: vi.fn().mockResolvedValue(undefined),
        // One settled step: the warm-up's USER_INPUT, already processed.
        getCascadeTrajectorySteps: vi.fn().mockResolvedValue({
          steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' }]
        })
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
  kleronMcpService: {
    issueSession: vi.fn().mockResolvedValue({
      url: 'http://127.0.0.1:1/mcp/tok-123456789',
      port: 1,
      sessionToken: 'tok-123456789',
      bearerToken: 'tok-123456789'
    }),
    waitForFirstRequest: vi.fn().mockResolvedValue(true),
    revoke: vi.fn(),
    revokeByConversation: vi.fn()
  }
}))

import { settingsService } from '../../../services/SettingsService'
import { broadcast } from '../../../services/windowBroadcast'
import { kleronMcpInteractionBroker } from '../../../services/KleronMcpInteractionBroker'
import { kleronMcpService } from '../../../services/KleronMcpService'
import { AntigravitySession } from '../session'

const SETTINGS: Record<string, unknown> = {
  'agents.mcp.enabled': true,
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

function parserEvents(): Array<{ type: string; [key: string]: unknown }> {
  return broadcastCalls()
    .filter(([channel]) => channel === 'parser:event')
    .flatMap(([, payload]) => payload as Array<{ type: string; [key: string]: unknown }>)
}

async function waitForEventCount(type: string, n: number): Promise<void> {
  await vi.waitFor(() => {
    const count = parserEvents().filter((e) => e.type === type).length
    if (count < n) throw new Error(`only ${count} ${type} broadcast(s) so far, want ${n}`)
  })
}

function settingsWith(overrides: Record<string, unknown>): void {
  const merged = { ...SETTINGS, ...overrides }
  vi.mocked(settingsService.get).mockImplementation(
    ((key: string) => merged[key]) as typeof settingsService.get
  )
}

describe('AntigravitySession -- MCP warmup (WS21-15)', () => {
  beforeEach(() => {
    vi.mocked(settingsService.get).mockImplementation(
      ((key: string) => SETTINGS[key]) as typeof settingsService.get
    )
    vi.mocked(kleronMcpService.issueSession).mockResolvedValue({
      url: 'http://127.0.0.1:1/mcp/tok-123456789',
      port: 1,
      sessionToken: 'tok-123456789',
      bearerToken: 'tok-123456789'
    })
    vi.mocked(kleronMcpService.waitForFirstRequest).mockResolvedValue(true)
    kleronMcpInteractionBroker.cancelAll('test reset')
  })

  afterEach(() => {
    vi.clearAllMocks()
    protocolInstances.length = 0
    clientInstances.length = 0
    nextRunEvents.length = 0
  })

  it('(a) first turn with MCP: sends warmup message, cancels invocation, waits for first request, and runs user turn', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    session.sendUser('c1', 'first user prompt')
    await waitForEventType('turn:end')

    const client = clientInstances[clientInstances.length - 1]
    expect(client.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    expect(client.sendUserCascadeMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringMatching(/^Session setup: Kleron has attached its tools/),
        blocking: false,
        cascadeId: 'cascade-1',
        maxGeneratorInvocations: 1
      }),
      undefined,
      expect.any(AbortSignal)
    )

    expect(client.cancelInvocation).toHaveBeenCalledTimes(1)
    expect(client.cancelInvocation).toHaveBeenCalledWith(
      'cascade-1',
      false,
      undefined,
      expect.any(AbortSignal)
    )

    expect(kleronMcpService.waitForFirstRequest).toHaveBeenCalledTimes(1)
    expect(kleronMcpService.waitForFirstRequest).toHaveBeenCalledWith('tok-123456789', 3000)

    const protocol = protocolInstances[protocolInstances.length - 1]
    expect(protocol.run).toHaveBeenCalledTimes(1)
    expect(protocol.run).toHaveBeenCalledWith(
      expect.objectContaining({
        userMessage: 'first user prompt'
      })
    )

    const warmupSendOrder = client.sendUserCascadeMessage.mock.invocationCallOrder[0]
    const protocolRunOrder = protocol.run.mock.invocationCallOrder[0]
    expect(warmupSendOrder).toBeLessThan(protocolRunOrder)
  })

  it('(b) second turn in the same session: no additional warm-up send (sendUserCascadeMessage warm-up count stays 1)', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    session.sendUser('c1', 'turn 1')
    await waitForEventType('turn:end')

    const client = clientInstances[clientInstances.length - 1]
    expect(client.sendUserCascadeMessage).toHaveBeenCalledTimes(1)

    session.sendUser('c1', 'turn 2')
    await waitForEventCount('turn:end', 2)

    expect(client.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    const protocol = protocolInstances[protocolInstances.length - 1]
    expect(protocol.run).toHaveBeenCalledTimes(2)
  })

  it('(c) MCP disabled: no warm-up send and no cancelInvocation, the turn still runs', async () => {
    settingsWith({ 'agents.mcp.enabled': false })
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    session.sendUser('c1', 'turn with mcp disabled')
    await waitForEventType('turn:end')

    const client = clientInstances[clientInstances.length - 1]
    expect(client.sendUserCascadeMessage).not.toHaveBeenCalled()
    expect(client.cancelInvocation).not.toHaveBeenCalled()
    const protocol = protocolInstances[protocolInstances.length - 1]
    expect(protocol.run).toHaveBeenCalledWith(
      expect.objectContaining({ userMessage: 'turn with mcp disabled' })
    )
  })

  it('(c) issueSession rejecting: no warm-up send and no cancelInvocation, the turn still runs', async () => {
    vi.mocked(kleronMcpService.issueSession).mockRejectedValueOnce(
      new Error('MCP server spawn failure')
    )
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    session.sendUser('c1', 'turn with failed mcp issuance')
    await waitForEventType('turn:end')

    const client = clientInstances[clientInstances.length - 1]
    expect(client.sendUserCascadeMessage).not.toHaveBeenCalled()
    expect(client.cancelInvocation).not.toHaveBeenCalled()
    const protocol = protocolInstances[protocolInstances.length - 1]
    expect(protocol.run).toHaveBeenCalledWith(
      expect.objectContaining({ userMessage: 'turn with failed mcp issuance' })
    )
  })

  it('(d) sendUserCascadeMessage rejects for the warm-up: the user turn still runs (protocol.run called)', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    const client = clientInstances[clientInstances.length - 1]
    client.sendUserCascadeMessage.mockRejectedValueOnce(
      new Error('RPC SendUserCascadeMessage failed')
    )

    session.sendUser('c1', 'turn after warmup error')
    await waitForEventType('turn:end')

    expect(client.sendUserCascadeMessage).toHaveBeenCalledTimes(1)
    const protocol = protocolInstances[protocolInstances.length - 1]
    expect(protocol.run).toHaveBeenCalledTimes(1)
    expect(protocol.run).toHaveBeenCalledWith(
      expect.objectContaining({ userMessage: 'turn after warmup error' })
    )

    const warmupSendOrder = client.sendUserCascadeMessage.mock.invocationCallOrder[0]
    const protocolRunOrder = protocol.run.mock.invocationCallOrder[0]
    expect(warmupSendOrder).toBeLessThan(protocolRunOrder)
  })

  it('(e) waits for the cancelled warm-up input to settle before sending the user turn', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    const client = clientInstances[clientInstances.length - 1]
    const running = {
      steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_RUNNING' }]
    }
    const done = {
      steps: [{ type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' }]
    }
    client.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] }) // history before the warm-up
      .mockResolvedValueOnce(running) // settle poll 1: still in flight
      .mockResolvedValueOnce(running) // settle poll 2: still in flight
      .mockResolvedValue(done)

    session.sendUser('c1', 'first user prompt')
    await waitForEventType('turn:end')

    const protocol = protocolInstances[protocolInstances.length - 1]
    expect(protocol.run).toHaveBeenCalledTimes(1)
    const polls = client.getCascadeTrajectorySteps.mock.invocationCallOrder
    expect(polls.length).toBeGreaterThanOrEqual(4)
    // The user turn starts only after the poll that saw the settled step.
    expect(polls[3]).toBeLessThan(protocol.run.mock.invocationCallOrder[0])
    expect(client.cancelInvocation.mock.invocationCallOrder[0]).toBeLessThan(polls[1])
  })
})
