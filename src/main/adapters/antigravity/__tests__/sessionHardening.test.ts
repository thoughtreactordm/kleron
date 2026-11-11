// @vitest-environment node
//
// Hardening pass over AntigravitySession (board cards 01M33VPN / 01M33VPY /
// 01M33VPE): turn-restart chaining, orphan tool results, per-session config
// reads, and the trajectory cursor/id carried across legs and turns. Mocks the
// Cascade client/protocol at the same seam `session.test.ts` does.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const h = await vi.hoisted(async () => await import('./_harness'))

vi.mock('../AntigravityCascadeClient', () => ({ AntigravityCascadeClient: h.clientCtor }))
vi.mock('../AntigravityCascadeProtocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../AntigravityCascadeProtocol')>()),
  AntigravityCascadeProtocol: h.protocolCtor
}))
vi.mock('../../../services/SettingsService', () => ({ settingsService: { get: vi.fn() } }))
vi.mock('../../../services/windowBroadcast', () => ({ broadcast: vi.fn() }))
vi.mock('../../../services/KleronMcpService', () => ({
  kleronMcpService: { issueSession: vi.fn(), revoke: vi.fn() }
}))

import { settingsService } from '../../../services/SettingsService'
import { broadcast } from '../../../services/windowBroadcast'
import { AntigravitySession } from '../session'
import {
  bindBroadcast,
  clientInstances,
  nextRunEvents,
  parserEvents,
  protocolInstances,
  waitForEventCount,
  type CascadeProtocolEvent
} from './_harness'

bindBroadcast(broadcast)

const SETTINGS: Record<string, unknown> = {
  'agents.mcp.enabled': false,
  'chat.claudeSessionIdleTimeoutMinutes': 60,
  'antigravity.turnTimeoutMs': 120_000,
  'agents.mcp.interactionTimeoutMinutes': 30,
  'antigravity.overrideIdeVersion': '',
  'antigravity.backgroundWaitMaxSeconds': 900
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

  // Pushing a queued message interrupts too, without `endCommands`. It must
  // not cancel a send that is already queued: that message was accepted, and
  // dropping it would lose it without an error. The second push is refused.
  it('keeps a queued restart when a pushed message interrupts, and refuses the push', async () => {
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
    expect(session.sendUser('c1', 'second')).toBe(true)
    session.interrupt('c1')
    expect(session.sendUser('c1', 'third')).toBe(false)
    releaseFirstTurn?.()

    await vi.waitFor(() => {
      if (protocolInstances[0].run.mock.calls.length < 2) throw new Error('turn 2 never started')
    })
    await waitForEventCount('turn:end', 1)
    expect(
      parserEvents().some((e) => e.type === 'agent:reasoning' && e.content === 'second turn answer')
    ).toBe(true)
  })

  // Streamed text arrives in pieces, and a piece can be just the whitespace
  // between two others. Each blank piece used to be swapped for a
  // "(model returned no text)" stand-in in the middle of the reply.
  it('passes a whitespace-only piece of streamed text through unchanged', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield { type: 'text', content: '| 4 oz' }
      yield { type: 'text', content: ' ' }
      yield { type: 'text', content: '| ~6.6 oz |' }
      yield { type: 'text', content: '\n' }
      yield { type: 'complete', cursor: 1 }
    })

    session.sendUser('c1', 'go')
    await waitForEventCount('turn:end', 1)

    const text = parserEvents()
      .filter((e) => e.type === 'agent:reasoning')
      .map((e) => e.content)
      .join('')
    expect(text).toBe('| 4 oz | ~6.6 oz |\n')
  })

  // Stop, send, Stop again inside the few hundred ms the first turn takes to
  // unwind: the second Stop found nothing new to abort, and the queued turn
  // then started and ran with its bubble already closed.
  it('does not start a queued restart that a second Stop cancelled', async () => {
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
      yield { type: 'text', content: 'third turn answer' }
      yield { type: 'complete', cursor: 2 }
    })

    session.sendUser('c1', 'first')
    await vi.waitFor(() => {
      if (protocolInstances[0]?.run.mock.calls.length !== 1) throw new Error('turn 1 not started')
    })

    session.interrupt('c1', { endCommands: true })
    expect(session.sendUser('c1', 'second')).toBe(true)
    session.interrupt('c1', { endCommands: true })
    releaseFirstTurn?.()

    // The first turn closes the bubble itself; 'second' never reaches the agent.
    await waitForEventCount('turn:end', 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(protocolInstances[0].run.mock.calls).toHaveLength(1)
    expect(parserEvents().filter((e) => e.type === 'turn:start')).toHaveLength(1)

    // The session is usable afterwards.
    expect(session.sendUser('c1', 'third')).toBe(true)
    await waitForEventCount('turn:end', 2)
    expect(protocolInstances[0].run.mock.calls).toHaveLength(2)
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

describe('AntigravitySession -- token usage (WS9-23)', () => {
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

  const usage = (messageId: string, inputTokens: number, outputTokens: number) =>
    ({
      type: 'usage',
      usage: { messageId, inputTokens, outputTokens, cacheReadTokens: 0 }
    }) as const

  it('emits agent:usage per call, resets the turn share per turn, and skips a replayed call', async () => {
    const session = new AntigravitySession({ parkPollIntervalMs: 5 })
    await session.start({ conversationId: 'c1', cwd: '', model: 'gemini-3.7-flash-high' })

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield usage('bot-a', 100, 10)
      yield usage('bot-b', 120, 5)
      yield { type: 'complete', cursor: 3 }
    })
    session.sendUser('c1', 'one')
    await waitForEventCount('turn:end', 1)

    nextRunEvents.push(async function* (): AsyncGenerator<CascadeProtocolEvent> {
      yield usage('bot-b', 120, 5)
      yield usage('bot-c', 200, 20)
      yield { type: 'complete', cursor: 5 }
    })
    session.sendUser('c1', 'two')
    await waitForEventCount('turn:end', 2)

    const emitted = parserEvents().filter((e) => e.type === 'agent:usage')
    expect(emitted).toHaveLength(3)
    expect(emitted.every((e) => e.usageSource === 'antigravity')).toBe(true)
    expect(emitted[1]).toMatchObject({ turnInputTokens: 220, inputTokens: 220 })
    expect(emitted[2]).toMatchObject({
      turnInputTokens: 200,
      turnOutputTokens: 20,
      inputTokens: 420,
      outputTokens: 35,
      contextUsedTokens: 220
    })
  })
})
