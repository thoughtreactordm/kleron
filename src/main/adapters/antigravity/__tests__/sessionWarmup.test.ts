// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = await vi.hoisted(async () => {
  const harness = await import('./_harness')
  return {
    ...harness,
    clientCtor: harness.createClientCtor([harness.WARMUP_SETTLED_STEP])
  }
})

vi.mock('../AntigravityCascadeClient', () => ({ AntigravityCascadeClient: h.clientCtor }))
vi.mock('../AntigravityCascadeProtocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../AntigravityCascadeProtocol')>()),
  AntigravityCascadeProtocol: h.protocolCtor
}))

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
      bearerToken: 'tok-123456789',
      headerAuthUrl: 'http://127.0.0.1:1/mcp'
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
import {
  bindBroadcast,
  clientInstances,
  nextRunEvents,
  protocolInstances,
  waitForEventCount,
  waitForEventType
} from './_harness'

bindBroadcast(broadcast)

const SETTINGS: Record<string, unknown> = {
  'agents.mcp.enabled': true,
  'chat.claudeSessionIdleTimeoutMinutes': 60,
  'antigravity.turnTimeoutMs': 120_000,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'antigravity.overrideIdeVersion': '',
  'antigravity.backgroundWaitMaxSeconds': 900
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
      bearerToken: 'tok-123456789',
      headerAuthUrl: 'http://127.0.0.1:1/mcp'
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

  it('(g) a warm-up on a later turn keeps the trajectoryId an earlier leg recorded', async () => {
    const session = new AntigravitySession()
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    type Entry = { trajectoryCursor?: { cascadeId: string; cursor: number; trajectoryId?: string } }
    const entry = (session as unknown as { sessions: Map<string, Entry> }).sessions.get('c1')!
    // As left by earlier tool-less turns plus a parked/resumed background leg.
    entry.trajectoryCursor = { cascadeId: 'cascade-1', cursor: 0, trajectoryId: 'traj-seed' }

    session.sendUser('c1', 'first turn with Kleron tools')
    await waitForEventType('turn:end')

    const client = clientInstances[clientInstances.length - 1]
    expect(client.cancelInvocation).toHaveBeenCalledTimes(1) // the warm-up ran
    expect(entry.trajectoryCursor?.trajectoryId).toBe('traj-seed')
  })

  it('(f) resumed cascade: after warm-up, first run() receives cursorHint >= N and offset 0 is queried only once', async () => {
    const session = new AntigravitySession()
    await session.start({
      conversationId: 'c1',
      cwd: '',
      model: 'gemini-3.7-flash-high',
      resumeSessionId: 'cascade-resumed'
    })

    const client = clientInstances[clientInstances.length - 1]
    const N = 5
    const existingSteps = Array.from({ length: N }, () => ({
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      status: 'CORTEX_STEP_STATUS_DONE'
    }))
    const warmupSettled = {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      status: 'CORTEX_STEP_STATUS_DONE'
    }

    client.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: existingSteps }) // offset 0: pre-existing history before warm-up
      .mockResolvedValue({ steps: [warmupSettled] }) // offset >= N: settle poll(s)

    session.sendUser('c1', 'resumed prompt')
    await waitForEventType('turn:end')

    const protocol = protocolInstances[protocolInstances.length - 1]
    expect(protocol.run).toHaveBeenCalledTimes(1)
    expect(protocol.run).toHaveBeenCalledWith(
      expect.objectContaining({
        userMessage: 'resumed prompt',
        cursorHint: expect.any(Number)
      })
    )
    const runCall = protocol.run.mock.calls[0][0]
    expect(runCall.cursorHint).toBeGreaterThanOrEqual(N)

    const callsWithOffset0 = client.getCascadeTrajectorySteps.mock.calls.filter(
      (call) => call[1] === 0
    )
    expect(callsWithOffset0.length).toBe(1)
  })
})
