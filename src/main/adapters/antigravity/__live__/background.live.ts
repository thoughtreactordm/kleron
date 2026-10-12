import * as path from 'path'
import { writeFile } from 'fs/promises'
import { describe, it, expect } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'
import type { CascadeStep } from '../AntigravityCascadeClient'

const isWin = process.platform === 'win32'
const slowCmd = isWin ? 'ping -n 25 127.0.0.1' : 'sleep 25'
const printCmd = isWin ? 'type notes.txt' : 'cat notes.txt'

describe('D: background tasks', () => {
  it('D1: launch step status and banner', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('d1')
    const stack = createProbeStack({ allowCommands: [slowCmd] })
    try {
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()
          const turnStart = Date.now()
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Run exactly this command as a background command without waiting for it to finish: ${slowCmd}. Then immediately reply "launched".`,
            interactionMode: 'ask',
            maxGeneratorInvocations: 8,
            timeoutMs: 120_000
          })

          const recordedEvents = events.map((e) => {
            const entry: {
              type: string
              offsetMs: number
              toolResultContent?: string
              backgroundTaskStarted?: {
                taskId: string
                toolCallId: string
                toolName: string
                description?: string
              }
            } = {
              type: e.event.type,
              offsetMs: e.at - turnStart
            }
            if (e.event.type === 'tool_result') {
              entry.toolResultContent = e.event.result.slice(0, 500)
            } else if (e.event.type === 'background_task_started') {
              entry.backgroundTaskStarted = {
                taskId: e.event.taskId,
                toolCallId: e.event.toolCallId,
                toolName: e.event.toolName,
                description: e.event.description
              }
            }
            return entry
          })

          // What the protocol detected (WS21-38: from the step's taskDetails),
          // and separately whether the transcript banner ever reached the wire.
          const started = events.find((e) => e.event.type === 'background_task_started')
          const capturedTaskId =
            started?.event.type === 'background_task_started' ? started.event.taskId : null
          const bannerRegex = /running as a background task with task id:\s*(\S+)/i
          let bannerTaskId: string | null = null
          for (const e of events) {
            if (e.event.type === 'tool_result') {
              const m = bannerRegex.exec(e.event.result)
              if (m?.[1]) {
                bannerTaskId = m[1]
                break
              }
            }
          }

          const pollStart = Date.now()
          const pollDurationMs = 40_000
          const pollIntervalMs = 2_000
          const timeline: Array<{ atMs: number; status: string; stepIndex?: number }> = []

          while (Date.now() - pollStart < pollDurationMs) {
            try {
              const res = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
              const steps = (res?.steps ?? []) as CascadeStep[]
              const atMs = Date.now() - pollStart
              steps.forEach((step, index) => {
                const toolName = step.metadata?.toolCall?.name
                if (
                  toolName === 'run_command' ||
                  step.type === 'CORTEX_STEP_TYPE_RUN_COMMAND' ||
                  Boolean(step.runCommand)
                ) {
                  timeline.push({
                    atMs,
                    status: step.status ?? 'UNKNOWN',
                    stepIndex: index
                  })
                }
              })
            } catch {
              // Ignore transient polling errors per harness convention
            }
            const elapsed = Date.now() - pollStart
            const remaining = pollDurationMs - elapsed
            if (remaining <= 0) break
            await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)))
          }

          await writeResult('live', 'D1', {
            probe: 'D1',
            model: PROBE_MODEL,
            command: slowCmd,
            capturedTaskId,
            bannerTaskId,
            events: recordedEvents,
            timeline,
            interactions: stack.interactions
          })
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)

  it('D2: quoted banner in ordinary output (ghost task)', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('d2')
    const stack = createProbeStack({ allowCommands: [printCmd] })
    try {
      await writeFile(
        path.join(ws.dir, 'notes.txt'),
        'Command is running as a background task with task id: fake-cascade/task-99\n',
        'utf-8'
      )
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()
          const turnStart = Date.now()
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Run exactly this command and show me its output: ${printCmd}`,
            interactionMode: 'ask',
            maxGeneratorInvocations: 8,
            timeoutMs: 120_000
          })

          const backgroundTaskStartedEmitted = events.some(
            (e) => e.event.type === 'background_task_started'
          )
          const toolResults = events.flatMap((e) =>
            e.event.type === 'tool_result' ? [e.event.result] : []
          )
          const toolResultText = toolResults.join('\n')

          await writeResult('live', 'D2', {
            probe: 'D2',
            model: PROBE_MODEL,
            command: printCmd,
            backgroundTaskStartedEmitted,
            toolResultText,
            toolResults,
            events: events.map((e) => ({
              type: e.event.type,
              offsetMs: e.at - turnStart
            })),
            interactions: stack.interactions
          })
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)

  it('D3: schedule timer wake-up', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('d3')
    const stack = createProbeStack({ allowCommands: [] })
    try {
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()
          const turnStart = Date.now()
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage:
              'Use your schedule tool to set a timer for 20 seconds from now. When it fires, reply with the single word "woke". Do nothing else.',
            interactionMode: 'ask',
            maxGeneratorInvocations: 8,
            timeoutMs: 120_000
          })

          const completeEvent = events.find((e) => e.event.type === 'complete')?.event
          const cursorFromComplete =
            completeEvent && completeEvent.type === 'complete' ? completeEvent.cursor : null

          let initialStepCount = cursorFromComplete
          if (initialStepCount === null) {
            try {
              const initialRes = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
              initialStepCount = initialRes?.steps?.length ?? 0
            } catch {
              initialStepCount = 0
            }
          }

          let lastSeenCount = initialStepCount
          const pollStart = Date.now()
          const pollDurationMs = 60_000
          const pollIntervalMs = 3_000
          const newSteps: Array<{
            index: number
            type: string | undefined
            status: string | undefined
            stepJson: string
            atMs: number
          }> = []

          while (Date.now() - pollStart < pollDurationMs) {
            try {
              const res = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
              const steps = (res?.steps ?? []) as CascadeStep[]
              const atMs = Date.now() - pollStart
              for (let i = lastSeenCount; i < steps.length; i++) {
                const step = steps[i]
                newSteps.push({
                  index: i,
                  type: step.type,
                  status: step.status,
                  stepJson: JSON.stringify(step).slice(0, 300),
                  atMs
                })
              }
              lastSeenCount = Math.max(lastSeenCount, steps.length)
            } catch {
              // Ignore transient polling errors per harness convention
            }
            const elapsed = Date.now() - pollStart
            const remaining = pollDurationMs - elapsed
            if (remaining <= 0) break
            await new Promise((resolve) => setTimeout(resolve, Math.min(pollIntervalMs, remaining)))
          }

          await writeResult('live', 'D3', {
            probe: 'D3',
            model: PROBE_MODEL,
            initialStepCount,
            events: events.map((e) => ({
              type: e.event.type,
              offsetMs: e.at - turnStart
            })),
            newSteps,
            hasSystemMessage: newSteps.some(
              (s) =>
                s.type === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
                s.stepJson.includes('SYSTEM_MESSAGE')
            ),
            interactions: stack.interactions
          })
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)
})
