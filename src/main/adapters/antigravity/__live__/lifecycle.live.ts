import { describe, it, expect } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL,
  type TimedEvent
} from './harness'
import type { CascadeStep } from '../AntigravityCascadeClient'

interface StepRecord {
  index: number
  type: string
  status: string
  // Only set on SYSTEM_MESSAGE steps. 2.19.1 appends one after a cancelled,
  // then resumed, turn (first seen 2026-10-02); this records what it says.
  systemMessage?: {
    eventType: string | null
    message: string | null
    sender: string | null
    content: string | null
  }
}

function describeSystemMessage(step: CascadeStep): StepRecord['systemMessage'] | undefined {
  if (step.type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return undefined
  const sm = step.systemMessage
  const clip = (value: unknown): string | null =>
    typeof value === 'string' ? value.slice(0, 600) : null
  return {
    eventType: clip(sm?.eventType),
    message: clip(sm?.message),
    sender: clip(sm?.agentMessage?.sender),
    content: clip(sm?.agentMessage?.content)
  }
}

describe('F: cancel and missing cascades', () => {
  it('F1: cancel mid-command', async (): Promise<void> => {
    const slowCmd = process.platform === 'win32' ? 'ping -n 30 127.0.0.1' : 'sleep 30'
    const stack = createProbeStack({ allowCommands: [slowCmd] })
    const ws = await makeScratchWorkspace('f1')

    try {
      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()

          const turnStart = Date.now()
          const turn = runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Run exactly this command and wait for it, then reply "done": ${slowCmd}`,
            interactionMode: 'ask',
            maxGeneratorInvocations: 6,
            timeoutMs: 120_000
          })

          let msToRunning: number | null = null
          const pollStart = Date.now()
          const maxPollMs = 60_000

          while (Date.now() - pollStart < maxPollMs) {
            try {
              const res = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
              const steps = (res?.steps ?? []) as CascadeStep[]
              const isRunning = steps.some((step) => {
                const str = JSON.stringify(step)
                return (
                  str.includes('run_command') &&
                  typeof step.status === 'string' &&
                  step.status.includes('RUNNING')
                )
              })
              if (isRunning) {
                msToRunning = Date.now() - turnStart
                break
              }
            } catch {
              // Ignore transient polling errors
            }
            await new Promise((resolve) => setTimeout(resolve, 500))
          }

          let cancelError: string | null = null
          const cancelAt = Date.now()
          try {
            await stack.client.cancelInvocation(cascadeId, true)
          } catch (err: unknown) {
            cancelError = err instanceof Error ? err.message : String(err)
          }

          const events: TimedEvent[] = await turn.catch((): TimedEvent[] => [])

          const readSteps = async (): Promise<StepRecord[]> => {
            try {
              const res = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
              const steps = (res?.steps ?? []) as CascadeStep[]
              return steps.map((step, index) => ({
                index,
                type: String(step.type),
                status: String(step.status),
                systemMessage: describeSystemMessage(step)
              }))
            } catch {
              return []
            }
          }

          const readAfterDelay = async (delayMs: number): Promise<StepRecord[]> => {
            const remaining = cancelAt + delayMs - Date.now()
            if (remaining > 0) {
              await new Promise((resolve) => setTimeout(resolve, remaining))
            }
            return readSteps()
          }

          const stepsPlus1s = await readAfterDelay(1000)
          const stepsPlus3s = await readAfterDelay(3000)
          const stepsPlus8s = await readAfterDelay(8000)

          const last10EventTypes = events.slice(-10).map((e) => e.event.type)

          const resultFile = await writeResult('live', 'F1', {
            probe: 'F1',
            slowCmd,
            msToRunning,
            last10EventTypes,
            cancelError,
            readsAfterCancel: {
              plus1s: stepsPlus1s,
              plus3s: stepsPlus3s,
              plus8s: stepsPlus8s
            }
          })
          expect(resultFile).toBeTruthy()
        }
      )
    } finally {
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)

  it('F2: LoadTrajectory on an unknown cascade', async (): Promise<void> => {
    const stack = createProbeStack()
    const unknownCascadeId = '00000000-0000-0000-0000-000000000000'
    let outcome: { resolved: true } | { error: string }

    try {
      await stack.client.loadTrajectory(unknownCascadeId)
      outcome = { resolved: true }
    } catch (err: unknown) {
      outcome = { error: err instanceof Error ? err.message : String(err) }
    }

    const resultFile = await writeResult('live', 'F2', {
      probe: 'F2',
      cascadeId: unknownCascadeId,
      ...outcome
    })
    expect(resultFile).toBeTruthy()
  }, 600_000)
})
