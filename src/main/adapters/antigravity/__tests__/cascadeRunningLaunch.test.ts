// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import {
  AntigravityCascadeProtocol,
  mapCascadeStepToEvents,
  type CascadeProtocolEvent
} from '../AntigravityCascadeProtocol'
import type { AntigravityCascadeClient, CascadeStep } from '../AntigravityCascadeClient'

const BANNER = 'running as a background task with task id: task-1971'

function toolStep(name: string, status: string, result: string, id = 'call_1'): CascadeStep {
  return {
    type: 'CORTEX_STEP_TYPE_GENERIC',
    status,
    metadata: { toolCall: { id, name } },
    generic: { result: { result } }
  } as CascadeStep
}

const terminalPlannerResponse: CascadeStep = {
  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
  status: 'CORTEX_STEP_STATUS_DONE',
  plannerResponse: { response: 'All done.', toolCalls: [] }
}

function fakeClient(): {
  getCascadeTrajectorySteps: ReturnType<typeof vi.fn>
  sendUserCascadeMessage: ReturnType<typeof vi.fn>
  cancelInvocation: ReturnType<typeof vi.fn>
  handleUserInteraction: ReturnType<typeof vi.fn>
} {
  return {
    getCascadeTrajectorySteps: vi.fn(),
    sendUserCascadeMessage: vi.fn().mockResolvedValue(undefined),
    cancelInvocation: vi.fn().mockResolvedValue(undefined),
    handleUserInteraction: vi.fn().mockResolvedValue(undefined)
  }
}

async function runTurn(fake: ReturnType<typeof fakeClient>): Promise<CascadeProtocolEvent[]> {
  const protocol = new AntigravityCascadeProtocol({
    cascadeClient: {
      ...fake,
      // Forwards to the cancel mock, as the real stopCascade starts with a cancel.
      stopCascade: (id: string, signal?: AbortSignal) =>
        fake.cancelInvocation(id, true, undefined, signal).then(() => ({ stopped: [] }))
    } as unknown as AntigravityCascadeClient,
    pollIntervalMs: 0
  })
  const out: CascadeProtocolEvent[] = []
  for await (const ev of protocol.run({
    cascadeId: 'c1',
    modelKeyOrEnum: 'MODEL_PLACEHOLDER_M318',
    userMessage: 'hi'
  })) {
    out.push(ev)
  }
  return out
}

describe('RUNNING background-launch steps', () => {
  it('maps a RUNNING run_command launch to tool_result + background_task_started', () => {
    const events = mapCascadeStepToEvents(
      toolStep('run_command', 'CORTEX_STEP_STATUS_RUNNING', BANNER)
    )
    expect(events.some((e) => e.type === 'tool_result')).toBe(true)
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'background_task_started', taskId: 'task-1971' })
    )
  })

  it('maps a RUNNING schedule launch the same way', () => {
    const events = mapCascadeStepToEvents(
      toolStep('schedule', 'CORTEX_STEP_STATUS_RUNNING', BANNER)
    )
    expect(events.some((e) => e.type === 'tool_result')).toBe(true)
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'background_task_started', taskId: 'task-1971' })
    )
  })

  // A non-launch RUNNING step never reaches mapCascadeStepToEvents in
  // production -- the poll loop stops the batch first (covered below). What
  // matters here is that mapping one can never report a result or a task.
  it('never reports a result or a task for a RUNNING run_command with no launch banner', () => {
    const events = mapCascadeStepToEvents(
      toolStep('run_command', 'CORTEX_STEP_STATUS_RUNNING', 'still compiling...')
    )
    expect(events.some((e) => e.type === 'tool_result')).toBe(false)
    expect(events.some((e) => e.type === 'background_task_started')).toBe(false)
  })

  it('never reports a result or a task for a RUNNING view_file carrying the banner text', () => {
    const events = mapCascadeStepToEvents(
      toolStep('view_file', 'CORTEX_STEP_STATUS_RUNNING', BANNER)
    )
    expect(events.some((e) => e.type === 'tool_result')).toBe(false)
    expect(events.some((e) => e.type === 'background_task_started')).toBe(false)
  })
})

describe('poll loop across RUNNING steps', () => {
  it('advances past a RUNNING launch step so the rest of the turn is consumed', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] }) // baseline
      .mockResolvedValueOnce({
        steps: [
          toolStep('run_command', 'CORTEX_STEP_STATUS_RUNNING', BANNER),
          terminalPlannerResponse
        ]
      })

    const events = await runTurn(fake)

    expect(events).toContainEqual(
      expect.objectContaining({ type: 'background_task_started', taskId: 'task-1971' })
    )
    expect(events).toContainEqual({ type: 'text', content: 'All done.' })
    expect(events.at(-1)).toEqual(expect.objectContaining({ type: 'complete', cursor: 2 }))
    // Baseline plus a single poll: the launch step did not hold the cursor.
    expect(fake.getCascadeTrajectorySteps).toHaveBeenCalledTimes(2)
  })

  it('still holds the cursor on a RUNNING foreground command until its real result arrives', async () => {
    const fake = fakeClient()
    fake.getCascadeTrajectorySteps
      .mockResolvedValueOnce({ steps: [] }) // baseline
      .mockResolvedValueOnce({
        steps: [
          toolStep('run_command', 'CORTEX_STEP_STATUS_RUNNING', 'still compiling...'),
          terminalPlannerResponse
        ]
      })
      .mockResolvedValueOnce({
        steps: [
          toolStep('run_command', 'CORTEX_STEP_STATUS_DONE', 'tests passed'),
          terminalPlannerResponse
        ]
      })

    const events = await runTurn(fake)

    // The second poll re-fetched from the same cursor instead of skipping ahead.
    expect(fake.getCascadeTrajectorySteps).toHaveBeenNthCalledWith(3, 'c1', 0, undefined, undefined)
    const results = events.filter((e) => e.type === 'tool_result')
    expect(results).toHaveLength(1)
    expect(results[0]).toEqual(expect.objectContaining({ result: 'tests passed' }))
    expect(events.some((e) => e.type === 'tool_error')).toBe(false)
    expect(events.some((e) => e.type === 'background_task_started')).toBe(false)
  })
})
