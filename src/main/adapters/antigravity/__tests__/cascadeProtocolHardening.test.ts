// @vitest-environment node
//
// Hardening pass over AntigravityCascadeProtocol (board cards 01M33VNS /
// 01M33VP2 / 01M33VPE): malformed tool arguments, empty system messages,
// bounded interaction waits, a server-side cancel on every give-up path, and
// the trajectory identity a resumed leg has no echo of its own to harvest.
// Kept beside `cascadeProtocol.test.ts` rather than inside it -- same fixtures,
// but these all assert on failure modes rather than the happy path.
import { describe, expect, it, vi, type Mock } from 'vitest'
import {
  AntigravityCascadeProtocol,
  mapCascadeStepToEvents,
  type CascadeProtocolEvent
} from '../AntigravityCascadeProtocol'
import type { AntigravityCascadeClient, CascadeStep } from '../AntigravityCascadeClient'

type FakeClient = {
  getCascadeTrajectorySteps: Mock
  sendUserCascadeMessage: Mock
  cancelInvocation: Mock
  handleUserInteraction: Mock
}

function fakeClient(): FakeClient {
  return {
    getCascadeTrajectorySteps: vi.fn(),
    sendUserCascadeMessage: vi.fn().mockResolvedValue(undefined),
    cancelInvocation: vi.fn().mockResolvedValue(undefined),
    handleUserInteraction: vi.fn().mockResolvedValue(undefined)
  }
}

function client(fake: FakeClient): AntigravityCascadeClient {
  // The real stopCascade cancels the invocation (and stops the subagent tree);
  // forwarding to the cancel mock keeps the cancel assertions meaningful.
  const stopCascade = (id: string, signal?: AbortSignal): Promise<{ stopped: string[] }> =>
    fake.cancelInvocation(id, true, undefined, signal).then(() => ({ stopped: [] }))
  return { ...fake, stopCascade } as unknown as AntigravityCascadeClient
}

async function collect(gen: AsyncGenerator<CascadeProtocolEvent>): Promise<CascadeProtocolEvent[]> {
  const out: CascadeProtocolEvent[] = []
  for await (const ev of gen) out.push(ev)
  return out
}

const MODEL = 'MODEL_PLACEHOLDER_M318'

const terminalPlannerResponse: CascadeStep = {
  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
  status: 'CORTEX_STEP_STATUS_DONE',
  plannerResponse: { response: 'All done.', toolCalls: [] }
}

const echo = (trajectoryId: string): CascadeStep => ({
  type: 'CORTEX_STEP_TYPE_USER_INPUT',
  status: 'CORTEX_STEP_STATUS_DONE',
  metadata: { sourceTrajectoryStepInfo: { trajectoryId, cascadeId: 'c1' } }
})

const waiting: CascadeStep = {
  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
  status: 'CORTEX_STEP_STATUS_WAITING',
  metadata: { toolCall: { id: 'tc1', name: 'run_command' } },
  requestedInteraction: { runCommand: {} }
}

describe('mapCascadeStepToEvents -- malformed tool-call arguments', () => {
  function plannerWithArgs(argumentsJson: string): CascadeStep {
    return {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: { toolCalls: [{ id: 'tc1', name: 'run_command', argumentsJson }] }
    }
  }

  // `JSON.parse('null')` is null, and the old blind cast handed that to callers
  // that immediately read a property off it -- "Cannot read properties of null".
  it.each([
    ['a literal null', 'null'],
    ['an array', '[1,2,3]'],
    ['a bare string', '"just text"'],
    ['a number', '42'],
    ['malformed JSON', '{not json']
  ])('degrades %s to no-args while keeping the tool call itself', (_label, argumentsJson) => {
    expect(mapCascadeStepToEvents(plannerWithArgs(argumentsJson))).toEqual([
      { type: 'tool_call', id: 'tc1', name: 'run_command', args: {} }
    ])
  })

  it('passes a real object through untouched', () => {
    expect(mapCascadeStepToEvents(plannerWithArgs('{"CommandLine":"npm test"}'))).toEqual([
      { type: 'tool_call', id: 'tc1', name: 'run_command', args: { CommandLine: 'npm test' } }
    ])
  })
})

describe('mapCascadeStepToEvents -- empty SYSTEM_MESSAGE payloads', () => {
  it('emits nothing when the payload carries neither a sender nor any content', () => {
    expect(
      mapCascadeStepToEvents({
        type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
        status: 'CORTEX_STEP_STATUS_DONE',
        systemMessage: { message: '   ' }
      })
    ).toEqual([])
  })

  // A child reporting back with nothing to say still resolves its task.
  it('still emits when a sender is present but the content is empty', () => {
    expect(
      mapCascadeStepToEvents({
        type: 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE',
        status: 'CORTEX_STEP_STATUS_DONE',
        systemMessage: { agentMessage: { sender: 'child-1', content: '' } }
      })
    ).toEqual([{ type: 'system_message', sender: 'child-1', content: '' }])
  })
})

describe('AntigravityCascadeProtocol -- cancelling on every give-up path', () => {
  it('cancels the cascade server-side when poll retries are exhausted', async () => {
    const fake = fakeClient()
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] }
      throw new Error('persistent connection refusal')
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' })
    )

    expect(events).toEqual([{ type: 'error', error: 'persistent connection refusal', fatal: true }])
    // Reporting and walking away left the cascade generating server-side.
    expect(fake.cancelInvocation).toHaveBeenCalledWith(
      'c1',
      true,
      undefined,
      expect.any(AbortSignal)
    )
  })

  // The turn's own signal is already aborted by the time giveUp runs on an
  // abort-driven path, which destroyed the RPC before it was ever transmitted.
  it('cancels with a fresh, unaborted signal rather than the turn signal', async () => {
    const fake = fakeClient()
    const controller = new AbortController()
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      if (polls === 1) return { steps: [] }
      if (polls === 2) return { steps: [echo('t1'), waiting] }
      return { steps: [echo('t1'), waiting] }
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      // No handler -> a WAITING step takes the giveUp path immediately.
      interactionHandler: undefined
    })
    await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        userMessage: 'hi',
        abortSignal: controller.signal
      })
    )

    expect(fake.cancelInvocation).toHaveBeenCalled()
    for (const call of fake.cancelInvocation.mock.calls) {
      expect(call[3]).not.toBe(controller.signal)
      expect((call[3] as AbortSignal).aborted).toBe(false)
    }
  })
})

describe('AntigravityCascadeProtocol -- bounded interaction waits', () => {
  it('gives up on a handler that never answers, instead of parking the turn forever', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValue({ steps: [echo('t1'), waiting] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      // Never settles -- the exact shape that used to hang the turn.
      interactionHandler: () => new Promise(() => {})
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        userMessage: 'hi',
        // Seconds -> ms inside the protocol; small enough to keep the test fast.
        userInteractionTimeoutSeconds: 0.05
      })
    )

    expect(events).toEqual([
      { type: 'error', error: expect.stringMatching(/did not answer within/i), fatal: true }
    ])
    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    expect(fake.cancelInvocation).toHaveBeenCalled()
  })

  it('gives up on an answered step that stays WAITING, not after the full pending budget', async () => {
    const fake = fakeClient()
    // 30s of simulated wall time per poll, so the 45s post-answer cap is
    // crossed on the second poll after the answer rather than in real time.
    let t = 1_000_000
    const now = (): number => t
    let polls = 0
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      polls++
      t += 30_000
      if (polls === 1) return { steps: [] } // baseline cursor capture
      // The echo is consumed once and advances the cursor; every later poll
      // serves only the still-WAITING step, which therefore keeps the SAME
      // absolute index -- exactly what the server does, and what lets the
      // post-answer clock recognise it as the step it already answered.
      if (polls === 2) return { steps: [echo('t1'), waiting] }
      return { steps: [waiting] }
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      now,
      interactionHandler: async () => ({ runCommand: { confirm: true } })
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' })
    )

    // Answered exactly once, then abandoned on the cap -- never re-prompted.
    expect(fake.handleUserInteraction).toHaveBeenCalledTimes(1)
    expect(events[events.length - 1]).toEqual({
      type: 'error',
      error: expect.stringMatching(/parked on an interaction/i),
      fatal: true
    })
    expect(fake.cancelInvocation).toHaveBeenCalled()
  })

  it('keeps the protocol-resolved identity when a handler returns its own', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('t1'), waiting] })
      .mockResolvedValueOnce({ steps: [waiting] }) // re-read before answering
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () =>
        ({
          trajectoryId: 'handler-made-this-up',
          stepIndex: 999,
          runCommand: { confirm: true }
        }) as never
    })
    await collect(protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' }))

    expect(fake.handleUserInteraction).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ trajectoryId: 't1', stepIndex: 1 }),
      undefined,
      undefined
    )
  })
})

describe('AntigravityCascadeProtocol.resume -- seeded trajectoryId', () => {
  it('answers an interactive step on a resumed leg, which has no echo of its own', async () => {
    const fake = fakeClient()
    const ran: CascadeStep = {
      type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
      status: 'CORTEX_STEP_STATUS_DONE',
      metadata: { toolCall: { id: 'tc1', name: 'run_command' } },
      runCommand: { exitCode: 0 }
    }
    // No USER_INPUT echo anywhere: a resume never sends a message.
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [waiting] })
      .mockResolvedValueOnce({ steps: [waiting] }) // re-read before answering
      .mockResolvedValueOnce({ steps: [ran, terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: async () => ({ runCommand: { confirm: true } })
    })
    const events = await collect(
      protocol.resume({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        cursor: 7,
        trajectoryId: 't-from-prior-leg'
      })
    )

    // Without the seed this cancelled the turn: "no trajectoryId was visible".
    expect(fake.handleUserInteraction).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ trajectoryId: 't-from-prior-leg', stepIndex: 7 }),
      undefined,
      undefined
    )
    expect(events.some((e) => e.type === 'complete')).toBe(true)
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })

  it('reports the harvested trajectoryId on complete so the next leg can be seeded', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('t9'), terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' })
    )

    expect(events[events.length - 1]).toEqual({
      type: 'complete',
      cursor: 2,
      trajectoryId: 't9'
    })
  })

  it('omits trajectoryId entirely when no step of the leg exposed one', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' })
    )

    expect(events[events.length - 1]).toEqual({ type: 'complete', cursor: 1 })
  })
})

describe('AntigravityCascadeProtocol.run -- cursorHint', () => {
  it('counts forward from the hint instead of re-reading the trajectory from 0', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      // Only the 2 steps after the hint come back, not all 42.
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse, terminalPlannerResponse] })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        userMessage: 'hi',
        cursorHint: 40
      })
    )

    expect(fake.getCascadeTrajectorySteps.mock.calls[0][1]).toBe(40)
    // 40 (hint) + 2 (steps after it) = 42, then 1 consumed this turn.
    expect(events[events.length - 1]).toEqual({ type: 'complete', cursor: 43 })
  })

  it('still reads from 0 when no hint is given', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    await collect(protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' }))

    expect(fake.getCascadeTrajectorySteps.mock.calls[0][1]).toBe(0)
  })
})

describe('AntigravityCascadeProtocol -- Stop (abortSignal) quiet exits', () => {
  it('returns quietly when aborted during the pre-send trajectory read', async () => {
    const fake = fakeClient()
    const controller = new AbortController()
    fake.getCascadeTrajectorySteps.mockImplementation(async () => {
      controller.abort()
      throw new Error('aborted pre-send read')
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        userMessage: 'hi',
        abortSignal: controller.signal
      })
    )

    expect(events).toEqual([])
    expect(fake.sendUserCascadeMessage).not.toHaveBeenCalled()
  })

  it('returns quietly when aborted during sendUserCascadeMessage', async () => {
    const fake = fakeClient()
    const controller = new AbortController()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] })
    fake.sendUserCascadeMessage.mockImplementation(async () => {
      controller.abort()
      throw new Error('aborted send')
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        userMessage: 'hi',
        abortSignal: controller.signal
      })
    )

    expect(events).toEqual([])
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })

  it('returns quietly when aborted during a stall-watchdog nudge', async () => {
    const fake = fakeClient()
    const controller = new AbortController()
    let nowMs = 1_000
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [] })
    fake.sendUserCascadeMessage
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(async () => {
        controller.abort()
        throw new Error('aborted nudge')
      })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      idleStallMs: 500,
      now: () => {
        nowMs += 600
        return nowMs
      }
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        userMessage: 'hi',
        abortSignal: controller.signal
      })
    )

    expect(events.map((e) => e.type)).toEqual(['stall_nudge'])
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })

  it('returns immediately when aborted during an open permission prompt without waiting out the timeout', async () => {
    const fake = fakeClient()
    const controller = new AbortController()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [echo('traj-1'), waiting] })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: client(fake),
      pollIntervalMs: 0,
      interactionHandler: () =>
        new Promise(() => {
          // Abort while the prompt is open; the handler promise itself never settles.
          queueMicrotask(() => controller.abort())
        })
    })
    const events = await collect(
      protocol.run({
        cascadeId: 'c1',
        modelKeyOrEnum: MODEL,
        userMessage: 'hi',
        userInteractionTimeoutSeconds: 60,
        abortSignal: controller.signal
      })
    )

    expect(events).toEqual([])
    expect(fake.handleUserInteraction).not.toHaveBeenCalled()
    expect(fake.cancelInvocation).not.toHaveBeenCalled()
  })
})

describe('AntigravityCascadeProtocol -- stream cache and live-text reconciliation', () => {
  it('forgets pre-send RUNNING/IDLE transitions so the new turn is not ended before its reply', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] })

    let pushUpdate!: (u: Record<string, unknown>) => void
    const streamAgentState = vi.fn(
      (_id: string, onUpdate: (u: Record<string, unknown>) => void) => {
        pushUpdate = onUpdate
        // While sendGate waits before the send, the server finishes a prior run:
        // RUNNING -> IDLE with fullyIdle: true.
        onUpdate({ status: 'CASCADE_RUN_STATUS_RUNNING' })
        queueMicrotask(() => {
          onUpdate({ status: 'CASCADE_RUN_STATUS_IDLE', fullyIdle: true })
        })
        return new Promise<void>(() => {})
      }
    )

    fake.sendUserCascadeMessage.mockImplementation(async () => {
      // After the send, the echo step lands while status is still the old IDLE,
      // followed by the real planner reply.
      queueMicrotask(() => {
        pushUpdate({
          mainTrajectoryUpdate: {
            stepsUpdate: {
              indices: [0],
              steps: [echo('traj-1')],
              totalLength: 1
            }
          }
        })
        queueMicrotask(() => {
          pushUpdate({
            status: 'CASCADE_RUN_STATUS_IDLE',
            fullyIdle: true,
            mainTrajectoryUpdate: {
              stepsUpdate: {
                indices: [1],
                steps: [terminalPlannerResponse],
                totalLength: 2
              }
            }
          })
        })
      })
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: { ...client(fake), streamAgentState } as unknown as AntigravityCascadeClient,
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' })
    )

    expect(events).toEqual([
      { type: 'text', content: 'All done.' },
      { type: 'complete', cursor: 2, trajectoryId: 'traj-1' }
    ])
  })

  it('does not repeat streamed text behind the revised notice when DONE differs only by surrounding whitespace', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps.mockResolvedValueOnce({ steps: [] })

    let pushUpdate!: (u: Record<string, unknown>) => void
    const streamAgentState = vi.fn(
      (_id: string, onUpdate: (u: Record<string, unknown>) => void) => {
        pushUpdate = onUpdate
        onUpdate({ status: 'CASCADE_RUN_STATUS_IDLE', fullyIdle: true })
        return new Promise<void>(() => {})
      }
    )

    fake.sendUserCascadeMessage.mockImplementationOnce(async () => {
      // Present on the first consumeLoop iteration so emitLiveText streams it.
      pushUpdate({
        status: 'CASCADE_RUN_STATUS_RUNNING',
        mainTrajectoryUpdate: {
          stepsUpdate: {
            indices: [0],
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_GENERATING',
                plannerResponse: { response: '  Hello world  \n' }
              }
            ],
            totalLength: 1
          }
        }
      })
      setTimeout(() => {
        pushUpdate({
          status: 'CASCADE_RUN_STATUS_IDLE',
          fullyIdle: true,
          mainTrajectoryUpdate: {
            stepsUpdate: {
              indices: [0],
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  plannerResponse: { response: 'Hello world!', toolCalls: [] }
                }
              ],
              totalLength: 1
            }
          }
        })
      }, 0)
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: { ...client(fake), streamAgentState } as unknown as AntigravityCascadeClient,
      pollIntervalMs: 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' })
    )

    expect(events).toEqual([
      { type: 'text', content: '  Hello world  \n' },
      { type: 'text', content: '!' },
      { type: 'complete', cursor: 1 }
    ])
  })

  it('forces a unary re-sync after a stream reopen even when the clock reads 0', async () => {
    const fake = fakeClient()
    // 1st call: pre-send cursor read; 2nd call: post-reopen forced re-sync.
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] })
      .mockResolvedValueOnce({ steps: [terminalPlannerResponse] })

    let endFirstStream!: () => void
    let call = 0
    const streamAgentState = vi.fn(
      (_id: string, onUpdate: (u: Record<string, unknown>) => void) => {
        call++
        onUpdate({ status: 'CASCADE_RUN_STATUS_IDLE', fullyIdle: true })
        if (call === 1) {
          return new Promise<void>((resolve) => {
            endFirstStream = resolve
          })
        }
        return new Promise<void>(() => {})
      }
    )

    fake.sendUserCascadeMessage.mockImplementationOnce(async () => {
      // Drop the first stream mid-leg (after openFeed enters consumeLoop) so consumeLoop reopens it.
      setTimeout(() => endFirstStream(), 0)
    })

    const protocol = new AntigravityCascadeProtocol({
      cascadeClient: { ...client(fake), streamAgentState } as unknown as AntigravityCascadeClient,
      pollIntervalMs: 0,
      now: () => 0
    })
    const events = await collect(
      protocol.run({ cascadeId: 'c1', modelKeyOrEnum: MODEL, userMessage: 'hi' })
    )

    expect(streamAgentState).toHaveBeenCalledTimes(2)
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(2)
    expect(events).toEqual([
      { type: 'text', content: 'All done.' },
      { type: 'complete', cursor: 1 }
    ])
  })
})
