// @vitest-environment node
//
// Hardening pass over AntigravitySession (board cards 01M33VPN / 01M33VPY /
// 01M33VPE): turn-restart chaining, orphan tool results, per-session config
// reads, and the trajectory cursor/id carried across legs and turns. Mocks the
// Cascade client/protocol at the same seam `session.test.ts` does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CascadeProtocolEvent } from '../AntigravityCascadeProtocol'

const { protocolCtor, clientCtor, protocolInstances, clientInstances, nextRunEvents } = vi.hoisted(
  () => {
    const protocolInstances: Array<{
      run: ReturnType<typeof vi.fn>
      resume: ReturnType<typeof vi.fn>
    }> = []
    const clientInstances: Array<{
      ensureCascade: ReturnType<typeof vi.fn>
      cancelInvocation: ReturnType<typeof vi.fn>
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
        getCascadeTrajectorySteps: vi.fn().mockResolvedValue({ steps: [] })
      }
      clientInstances.push(inst)
      return inst
    })

    const protocolCtor = vi.fn(() => {
      const nextGen = (): AsyncGenerator<CascadeProtocolEvent> => {
        const factory = nextRunEvents.shift()
        return factory ? factory() : defaultGen()
      }
      const inst = { run: vi.fn(nextGen), resume: vi.fn(nextGen) }
      protocolInstances.push(inst)
      return inst
    })

    return { protocolCtor, clientCtor, protocolInstances, clientInstances, nextRunEvents }
  }
)

vi.mock('../AntigravityCascadeClient', () => ({ AntigravityCascadeClient: clientCtor }))
vi.mock('../AntigravityCascadeProtocol', () => ({ AntigravityCascadeProtocol: protocolCtor }))
vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: vi.fn() } }))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: { issueSession: vi.fn(), revoke: vi.fn() }
}))

import { settingsService } from '../../../services/SettingsService'
import { broadcast } from '../../../services/windowBroadcast'
import { AntigravitySession } from '../session'

const SETTINGS: Record<string, unknown> = {
  'agents.mcp.enabled': false,
  'chat.claudeSessionIdleTimeoutMinutes': 60,
  'antigravity.turnTimeoutMs': 120_000,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'antigravity.overrideIdeVersion': '',
  'antigravity.backgroundWaitMaxSeconds': 900
}

function parserEvents(): Array<{ type: string; [key: string]: unknown }> {
  return (vi.mocked(broadcast).mock.calls as unknown as Array<[string, unknown]>)
    .filter(([channel]) => channel === 'parser:event')
    .flatMap(([, payload]) => payload as Array<{ type: string; [key: string]: unknown }>)
}

async function waitForEventCount(type: string, n: number): Promise<void> {
  await vi.waitFor(() => {
    const count = parserEvents().filter((e) => e.type === type).length
    if (count < n) throw new Error(`only ${count} ${type} broadcast(s) so far, want ${n}`)
  })
}

describe('AntigravitySession -- hardening', () => {
  beforeEach(() => {
    vi.mocked(settingsService.get).mockImplementation(
      ((key: string) => SETTINGS[key]) as typeof settingsService.get
    )
  })

  afterEach(() => {
    vi.clearAllMocks()
    protocolInstances.length = 0
    clientInstances.length = 0
    nextRunEvents.length = 0
  })

  // A `resume()` leg's `pendingCalls` never saw the announcements the FIRST
  // leg made, so every result arriving after a park used to be dropped here
  // and its tool card spun forever.
  it('emits a tool result even when this leg never saw the announcing tool call', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      // No preceding `tool_call` for call_orphan.
      yield {
        type: 'tool_result',
        id: 'call_orphan',
        name: 'view_file',
        result: 'file contents',
        description: 'Read a file'
      }
      yield { type: 'complete', cursor: 1 }
    })

    session.sendUser('c1', 'go')
    await waitForEventCount('turn:end', 1)

    const results = parserEvents().filter((e) => e.type === 'agent:tool-result')
    expect(results).toHaveLength(1)
    expect(results[0]).toMatchObject({
      callId: 'call_orphan',
      content: 'file contents',
      isError: false
    })
  })

  it('still attributes a result that DID have an announcing call, unchanged', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield { type: 'tool_call', id: 'call_1', name: 'view_file', args: { path: 'a.ts' } }
      yield { type: 'tool_result', id: 'call_1', name: 'view_file', result: 'ok' }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'go')
    await waitForEventCount('turn:end', 1)

    expect(parserEvents().filter((e) => e.type === 'agent:tool-result')).toHaveLength(1)
  })

  // The prompt must reach the agent whether the replaced turn resolved or
  // rejected, and the NEW turn must close its own bubble rather than
  // inheriting the old one's suppression flag.
  it('restarts after an interrupt and gives the new turn its own turn:end', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    let releaseFirstTurn: (() => void) | undefined
    const firstTurnBlocked = new Promise<void>((resolve) => {
      releaseFirstTurn = resolve
    })
    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      await firstTurnBlocked
      yield { type: 'complete', cursor: 1 }
    })
    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield { type: 'text', content: 'second turn answer' }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'first')
    await vi.waitFor(() => {
      if (protocolInstances[0]?.run.mock.calls.length !== 1) throw new Error('turn 1 not started')
    })

    session.interrupt('c1')
    // Lands while the interrupted turn is still unwinding -- queued, not rejected.
    expect(session.sendUser('c1', 'second')).toBe(true)
    releaseFirstTurn?.()

    // The restarted turn ran AND closed itself.
    await vi.waitFor(() => {
      if (protocolInstances[0].run.mock.calls.length < 2) throw new Error('turn 2 never started')
    })
    await waitForEventCount('turn:end', 1)
    expect(
      parserEvents().some((e) => e.type === 'agent:reasoning' && e.content === 'second turn answer')
    ).toBe(true)
  })

  // The old `configured` latch was never reset, so the FIRST session of the app
  // baked in `antigravity.overrideIdeVersion` for every later one.
  it('re-reads the server config on every start, not just the first', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })
    const readsAfterFirst = vi
      .mocked(settingsService.get)
      .mock.calls.filter(([key]) => key === 'antigravity.overrideIdeVersion').length

    await session.start({ conversationId: 'c2', cwd: '', model: 'gemini-3.7-flash-high' })
    const readsAfterSecond = vi
      .mocked(settingsService.get)
      .mock.calls.filter(([key]) => key === 'antigravity.overrideIdeVersion').length

    expect(readsAfterFirst).toBeGreaterThan(0)
    expect(readsAfterSecond).toBeGreaterThan(readsAfterFirst)
  })
})

describe('AntigravitySession -- trajectory cursor and id reuse', () => {
  beforeEach(() => {
    vi.mocked(settingsService.get).mockImplementation(
      ((key: string) => SETTINGS[key]) as typeof settingsService.get
    )
  })

  afterEach(() => {
    vi.clearAllMocks()
    protocolInstances.length = 0
    clientInstances.length = 0
    nextRunEvents.length = 0
  })

  it('seeds the next turn with the prior turn cursor instead of re-reading from 0', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield { type: 'complete', cursor: 12, trajectoryId: 'traj-a' }
    })
    session.sendUser('c1', 'first')
    await waitForEventCount('turn:end', 1)

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield { type: 'complete', cursor: 18, trajectoryId: 'traj-a' }
    })
    session.sendUser('c1', 'second')
    await waitForEventCount('turn:end', 2)

    const protocol = protocolInstances[0]
    // Turn 1 had nothing to carry; turn 2 rides on turn 1's reported cursor.
    expect(protocol.run.mock.calls[0][0]).not.toHaveProperty('cursorHint')
    expect(protocol.run.mock.calls[1][0]).toMatchObject({ cursorHint: 12 })
  })

  it('passes the carried trajectoryId into a resumed leg, which has no echo of its own', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield {
        type: 'background_task_started',
        taskId: 'task-1',
        toolCallId: 'call_1',
        toolName: 'run_command'
      }
      yield { type: 'complete', cursor: 4, trajectoryId: 'traj-b' }
    })
    // The park watcher sees a new step and the turn resumes.
    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield { type: 'system_message', sender: 'task-1', content: 'done' }
      yield { type: 'complete', cursor: 6, trajectoryId: 'traj-b' }
    })

    session.sendUser('c1', 'go')
    await vi.waitFor(() => {
      if (!parserEvents().some((e) => e.type === 'turn:waiting')) throw new Error('not parked yet')
    })
    clientInstances[0].getCascadeTrajectorySteps.mockResolvedValue({
      steps: [{ type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE', status: 'CORTEX_STEP_STATUS_DONE' }]
    })

    await vi.waitFor(() => {
      if (protocolInstances[0].resume.mock.calls.length === 0) throw new Error('no resume yet')
    })

    expect(protocolInstances[0].resume.mock.calls[0][0]).toMatchObject({
      cursor: 4,
      trajectoryId: 'traj-b'
    })
  })
})
