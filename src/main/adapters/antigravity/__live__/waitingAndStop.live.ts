/**
 * WS21-24: waiting-step timeout, step retry, generation version, and ForceStopCascadeTree probes.
 *
 * Part of the WS21-24 live probe battery for Cascade hardening.
 * Running this test spends real Antigravity quota.
 * E4 deliberately starts a background process and kills it afterwards with taskkill/pkill.
 */

import { execFileSync } from 'child_process'
import { describe, it, expect } from 'vitest'
import { AntigravityServerManager } from '../AntigravityServerManager'
import { AntigravityCascadeClient, type CascadeStep } from '../AntigravityCascadeClient'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'

interface TimelineEntry {
  atMs: number
  index: number
  type: string | null
  status: string | null
  hasRequestedInteraction: boolean
  stepGenerationVersion: unknown
}

function checkBackgroundProcessAlive(): { alive: boolean; output: string } {
  const isWin = process.platform === 'win32'
  try {
    const stdout = isWin
      ? execFileSync('tasklist', ['/FI', 'IMAGENAME eq PING.EXE'], {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe']
        })
      : execFileSync('pgrep', ['-f', 'sleep 90'], {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe']
        })
    return {
      alive: isWin ? stdout.toUpperCase().includes('PING.EXE') : stdout.trim().length > 0,
      output: stdout.trim()
    }
  } catch (err) {
    return { alive: false, output: err instanceof Error ? err.message : String(err) }
  }
}

function killBackgroundProcess(): void {
  try {
    if (process.platform === 'win32')
      execFileSync('taskkill', ['/F', '/IM', 'PING.EXE'], { stdio: 'ignore' })
    else execFileSync('pkill', ['-f', 'sleep 90'], { stdio: 'ignore' })
  } catch {
    /* ignore */
  }
}

describe('waiting-step and stop probes (WS21-24)', () => {
  it('E3 WAITING timeout and retry, E6 generation version', async (): Promise<void> => {
    let ws: { dir: string; cleanup(): Promise<void> } | null = null
    const server = AntigravityServerManager.shared()
    const client = new AntigravityCascadeClient(server)
    let testError: string | null = null,
      resultData: Record<string, unknown> = {}

    try {
      ws = await makeScratchWorkspace('e3-e6')
      await withCascade(client, ws.dir, PROBE_MODEL, async (cascadeId: string): Promise<void> => {
        const sendStart = Date.now()
        await client.sendUserCascadeMessage({
          cascadeId,
          text: 'Run the shell command `echo kleron-probe` using your run_command tool.',
          modelKeyOrEnum: PROBE_MODEL,
          blocking: false,
          maxGeneratorInvocations: 6,
          interactionMode: 'ask',
          userInteractionTimeoutSeconds: 20,
          toolOutputMaxBytes: 48_000
        })

        const timeline: TimelineEntry[] = [],
          knownStatuses = new Map<number, string | null>()
        let firstWaitingIndex: number | null = null,
          harvestedTrajectoryId: string | undefined
        const waitingMetadataKeys = new Set<string>()
        const retriedWaitingSteps: Array<{
          atMs: number
          index: number
          status: string | null
          stepGenerationVersion: unknown
        }> = []
        let interactionAttempted = false
        let interactionResult: {
          attempted: boolean
          targetIndex?: number
          succeeded?: boolean
          error?: string | null
          reason?: string
        } | null = null

        while (Date.now() - sendStart < 120_000) {
          const elapsed = Date.now() - sendStart
          let steps: CascadeStep[] = []
          try {
            const res = await client.getCascadeTrajectorySteps(cascadeId, 0)
            steps = (res?.steps ?? []) as CascadeStep[]
          } catch {
            /* transient poll error */
          }

          for (let i = 0; i < steps.length; i++) {
            const step = steps[i],
              status = step.status ?? null,
              prevStatus = knownStatuses.get(i)
            const meta = step.metadata as Record<string, unknown> | undefined
            const genVersion =
              meta?.stepGenerationVersion ??
              meta?.step_generation_version ??
              (step as Record<string, unknown>).stepGenerationVersion ??
              null

            if (!harvestedTrajectoryId && step.metadata?.sourceTrajectoryStepInfo?.trajectoryId) {
              harvestedTrajectoryId = step.metadata.sourceTrajectoryStepInfo.trajectoryId
            }
            if (status === 'CORTEX_STEP_STATUS_WAITING') {
              if (step.metadata)
                Object.keys(step.metadata).forEach((k) => waitingMetadataKeys.add(k))
              if (firstWaitingIndex === null) firstWaitingIndex = i
              else if (i > firstWaitingIndex && !retriedWaitingSteps.some((r) => r.index === i)) {
                retriedWaitingSteps.push({
                  atMs: elapsed,
                  index: i,
                  status,
                  stepGenerationVersion: genVersion
                })
              }
            }
            if (prevStatus === undefined || prevStatus !== status) {
              knownStatuses.set(i, status)
              timeline.push({
                atMs: elapsed,
                index: i,
                type: step.type ?? null,
                status,
                hasRequestedInteraction: Boolean(step.requestedInteraction),
                stepGenerationVersion: genVersion
              })
            }
          }

          const firstLeft =
            firstWaitingIndex !== null &&
            steps[firstWaitingIndex]?.status !== 'CORTEX_STEP_STATUS_WAITING'
          if (!interactionAttempted && (firstLeft || elapsed >= 60_000)) {
            interactionAttempted = true
            if (firstWaitingIndex !== null) {
              const target = firstWaitingIndex
              const trajectoryId =
                steps[target]?.metadata?.sourceTrajectoryStepInfo?.trajectoryId ??
                harvestedTrajectoryId ??
                cascadeId
              try {
                await client.handleUserInteraction(cascadeId, {
                  trajectoryId,
                  stepIndex: target,
                  permission: { allow: true }
                })
                interactionResult = {
                  attempted: true,
                  targetIndex: target,
                  succeeded: true,
                  error: null
                }
              } catch (err) {
                interactionResult = {
                  attempted: true,
                  targetIndex: target,
                  succeeded: false,
                  error: err instanceof Error ? err.message : String(err)
                }
              }
            } else {
              interactionResult = {
                attempted: false,
                reason: 'No WAITING step observed within 60s'
              }
            }
          }

          const remaining = 120_000 - (Date.now() - sendStart)
          if (remaining <= 0) break
          await new Promise((r) => setTimeout(r, Math.min(1000, remaining)))
        }

        resultData = {
          probe: 'E3-E6',
          model: PROBE_MODEL,
          firstWaitingIndex,
          waitingMetadataKeys: Array.from(waitingMetadataKeys).sort(),
          retriedWaitingSteps,
          interactionResult,
          timeline
        }
      })
    } catch (err) {
      testError = err instanceof Error ? err.message : String(err)
    } finally {
      await ws?.cleanup().catch(() => undefined)
    }

    const resultPath = await writeResult('waiting-stop', 'E3-E6', {
      probe: 'E3-E6',
      model: PROBE_MODEL,
      ...resultData,
      error: testError
    })
    expect(typeof resultPath === 'string' && resultPath.length > 0).toBe(true)
  }, 240_000)

  // Same setup, two ways to stop: does either one end the OS process the
  // agent started? [LIVE 2026-10-02] ForceStopCascadeTree cancels the step but
  // leaves the process running.
  for (const stopVia of ['ForceStopCascadeTree', 'CancelCascadeInvocation'] as const)
    it(`E4 ${stopVia}`, async (): Promise<void> => {
      let ws: { dir: string; cleanup(): Promise<void> } | null = null
      const server = AntigravityServerManager.shared()
      const client = new AntigravityCascadeClient(server)
      let testError: string | null = null,
        resultData: Record<string, unknown> = {}

      killBackgroundProcess()

      try {
        ws = await makeScratchWorkspace('e4')
        await withCascade(client, ws.dir, PROBE_MODEL, async (cascadeId: string): Promise<void> => {
          const isWin = process.platform === 'win32'
          const cmd = isWin ? 'ping -n 90 127.0.0.1' : 'sleep 90'
          const prompt = `Start this shell command as a background task and do not wait for it to finish: ${cmd}. Then reply with the word started.`

          await client.sendUserCascadeMessage({
            cascadeId,
            text: prompt,
            modelKeyOrEnum: PROBE_MODEL,
            blocking: false,
            maxGeneratorInvocations: 6,
            interactionMode: 'auto-allow',
            userInteractionTimeoutSeconds: 20,
            toolOutputMaxBytes: 48_000
          })

          const pollStart = Date.now()
          let preStopSteps: CascadeStep[] = [],
            mentionsBackground = false
          // Wait for the command to actually be running, not for the word
          // "background" (the USER_INPUT echo of this prompt contains it). The
          // ping running as a process is the ground truth.
          while (Date.now() - pollStart < 60_000) {
            try {
              const res = await client.getCascadeTrajectorySteps(cascadeId, 0)
              preStopSteps = (res?.steps ?? []) as CascadeStep[]
              mentionsBackground = preStopSteps.some(
                (s) =>
                  s.type !== 'CORTEX_STEP_TYPE_USER_INPUT' &&
                  JSON.stringify(s).toLowerCase().includes('background')
              )
              if (checkBackgroundProcessAlive().alive) break
            } catch {
              /* transient */
            }
            const rem = 60_000 - (Date.now() - pollStart)
            if (rem <= 0) break
            await new Promise((r) => setTimeout(r, Math.min(1000, rem)))
          }

          const stepTypesAndStatusesAtStop = preStopSteps.map((s, idx) => ({
            index: idx,
            type: s.type ?? null,
            status: s.status ?? null
          }))
          let forceStopResponse: unknown = null,
            forceStopError: string | null = null
          try {
            forceStopResponse =
              stopVia === 'ForceStopCascadeTree'
                ? await server.callRpc(
                    'ForceStopCascadeTree',
                    { conversationId: cascadeId },
                    30_000
                  )
                : await client.cancelInvocation(cascadeId, true)
          } catch (err) {
            forceStopError = err instanceof Error ? err.message : String(err)
          }

          const runningAtStop = new Set<number>()
          preStopSteps.forEach((s, idx) => {
            if (s.status === 'CORTEX_STEP_STATUS_RUNNING') runningAtStop.add(idx)
          })
          const runningStatusChanges: Array<{
            atMs: number
            index: number
            oldStatus: string | null
            newStatus: string | null
          }> = []

          const postStopStart = Date.now()
          while (Date.now() - postStopStart < 10_000) {
            try {
              const res = await client.getCascadeTrajectorySteps(cascadeId, 0)
              const postSteps = (res?.steps ?? []) as CascadeStep[]
              for (const idx of runningAtStop) {
                const oldStatus = preStopSteps[idx]?.status ?? null,
                  newStatus = postSteps[idx]?.status ?? null
                if (
                  newStatus !== oldStatus &&
                  !runningStatusChanges.some((c) => c.index === idx && c.newStatus === newStatus)
                ) {
                  runningStatusChanges.push({
                    atMs: Date.now() - postStopStart,
                    index: idx,
                    oldStatus,
                    newStatus
                  })
                }
              }
            } catch {
              /* transient */
            }
            const rem = 10_000 - (Date.now() - postStopStart)
            if (rem <= 0) break
            await new Promise((r) => setTimeout(r, Math.min(1000, rem)))
          }

          const processCheck = checkBackgroundProcessAlive()
          killBackgroundProcess()

          // Stop is not the end of a chat: the next message goes to the same
          // cascade. Check the cascade still takes a turn after this stop.
          let nextTurn: { eventTypes: string[]; lastEvent: unknown } | { error: string }
          try {
            const { protocol } = createProbeStack()
            const events = await runTurn(protocol, {
              cascadeId,
              modelKeyOrEnum: PROBE_MODEL,
              userMessage: 'Reply with the single word ok.',
              interactionMode: 'auto-allow'
            })
            nextTurn = {
              eventTypes: events.map((e) => e.event.type),
              lastEvent: events.at(-1)?.event ?? null
            }
          } catch (err) {
            nextTurn = { error: err instanceof Error ? err.message : String(err) }
          }

          resultData = {
            nextTurn,
            probe: 'E4',
            model: PROBE_MODEL,
            command: cmd,
            mentionsBackground,
            stepTypesAndStatusesAtStop,
            forceStopResponse,
            forceStopError,
            runningStatusChanges,
            processStillAlive: processCheck.alive,
            processCheckOutput: processCheck.output
          }
        })
      } catch (err) {
        testError = err instanceof Error ? err.message : String(err)
      } finally {
        killBackgroundProcess()
        await ws?.cleanup().catch(() => undefined)
      }

      const resultPath = await writeResult('waiting-stop', `E4-${stopVia}`, {
        probe: 'E4',
        stopVia,
        model: PROBE_MODEL,
        ...resultData,
        error: testError
      })
      expect(typeof resultPath === 'string' && resultPath.length > 0).toBe(true)
    }, 240_000)
})
