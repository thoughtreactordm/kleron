// Phase 1 gap check (WS21-26): Stop was verified against a `ping` only. This
// spawns a real native subagent whose task is a long command, calls
// `stopCascade` on the PARENT while the child is still running, and records
// what the server reports for the child afterwards. Spends real quota.
import { describe, expect, it } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  writeResult,
  PROBE_MODEL,
  type TimedEvent
} from './harness'
import type { CascadeProtocolEvent } from '../AntigravityCascadeProtocol'

interface TrajectorySummary {
  status?: string
  stepCount?: number
  [k: string]: unknown
}

async function runStatuses(
  stack: ReturnType<typeof createProbeStack>
): Promise<Record<string, TrajectorySummary>> {
  const res = await stack.server.callRpc<{
    trajectorySummaries?: Record<string, TrajectorySummary>
  }>('GetAllCascadeTrajectories', {}, 15_000)
  return res?.trajectorySummaries ?? {}
}

describe('Stop against a running subagent child (WS21-26 gap)', () => {
  it('S1: stopCascade on the parent while a child runs a long command', async () => {
    const slowCmd = process.platform === 'win32' ? 'ping -n 45 127.0.0.1' : 'sleep 45'
    const data: Record<string, unknown> = { probe: 'S1', slowCmd }
    const scratch = await makeScratchWorkspace('s1')
    const stack = createProbeStack({ allowCommands: [slowCmd] })
    try {
      await stack.server.ensureRunning()
      const { cascadeId } = await stack.client.startCascade(scratch.dir, PROBE_MODEL)
      data.parent = cascadeId
      try {
        const controller = new AbortController()
        const events: TimedEvent[] = []
        const start = Date.now()
        let childIds: string[] = []
        let stoppedAt: number | null = null
        let stopResult: unknown = null
        let stopError: string | null = null

        const turn = (async (): Promise<void> => {
          const gen = stack.protocol.run({
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage:
              `Use your invoke_subagent tool to start ONE subagent whose only task is to run exactly this command and wait for it: ${slowCmd}. ` +
              'Wait for the subagent to finish, then reply "done".',
            // auto-allow so the CHILD's run_command is not parked on a prompt
            // the parent handler can never see (G2).
            interactionMode: 'auto-allow',
            maxGeneratorInvocations: 10,
            timeoutMs: 240_000,
            abortSignal: controller.signal
          })
          for await (const event of gen as AsyncGenerator<CascadeProtocolEvent>) {
            events.push({ at: Date.now(), event })
            if (event.type === 'subagents_spawned') {
              childIds = event.children.map((c) => c.conversationId)
            }
          }
        })()

        // Wait for the child to be spawned, then give its command time to start.
        const spawnDeadline = Date.now() + 150_000
        while (childIds.length === 0 && Date.now() < spawnDeadline) {
          await new Promise((r) => setTimeout(r, 500))
        }
        data.childIds = childIds
        data.msToSpawn = childIds.length ? Date.now() - start : null
        await new Promise((r) => setTimeout(r, 12_000))
        data.statusesBeforeStop = pick(await runStatuses(stack), [cascadeId, ...childIds])

        stoppedAt = Date.now()
        try {
          stopResult = await stack.client.stopCascade(cascadeId)
        } catch (err) {
          stopError = err instanceof Error ? err.message : String(err)
        }
        controller.abort()
        await turn.catch(() => undefined)
        data.stop = { atMs: stoppedAt - start, result: stopResult, error: stopError }

        const after: Record<string, unknown> = {}
        for (const delayMs of [2_000, 8_000, 20_000]) {
          const remaining = stoppedAt + delayMs - Date.now()
          if (remaining > 0) await new Promise((r) => setTimeout(r, remaining))
          after[`plus${delayMs / 1000}s`] = pick(await runStatuses(stack), [cascadeId, ...childIds])
        }
        data.statusesAfterStop = after

        // The child's own trajectory: is its command step CANCELED or still RUNNING?
        const childSteps: Record<string, unknown> = {}
        for (const id of childIds) {
          try {
            const res = await stack.client.getCascadeTrajectorySteps(id, 0)
            childSteps[id] = (res?.steps ?? []).map((s, i) => ({
              index: i,
              type: s.type,
              status: s.status,
              tool: s.metadata?.toolCall?.name ?? null
            }))
          } catch (err) {
            childSteps[id] = { error: err instanceof Error ? err.message : String(err) }
          }
        }
        data.childSteps = childSteps
        data.events = events.map((e) => ({ atMs: e.at - start, type: e.event.type }))
      } finally {
        await stack.client.cancelInvocation(cascadeId, true).catch(() => undefined)
        await stack.client.untrackWorkspace(scratch.dir).catch(() => undefined)
      }
    } catch (err) {
      data.error = err instanceof Error ? err.message : String(err)
    } finally {
      await scratch.cleanup().catch(() => undefined)
    }
    expect(await writeResult('live', 'S1', data)).toBeTruthy()
  }, 420_000)
})

function pick(
  all: Record<string, TrajectorySummary>,
  ids: string[]
): Record<string, { status?: string; stepCount?: number } | null> {
  const out: Record<string, { status?: string; stepCount?: number } | null> = {}
  for (const id of ids) {
    const s = all[id]
    out[id] = s ? { status: s.status, stepCount: s.stepCount } : null
  }
  return out
}
