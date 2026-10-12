// WS21-30 latency check: does StreamAgentStateUpdates push a step's WAITING
// transition, and how quickly does each transport notice it? Runs the same
// ask-mode turn on polling with an independent raw stream subscription
// recording every frame's step statuses, then on the push feed, and
// records when the interaction handler was called in each. Spends quota.
import { describe, expect, it } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'

const CMD = 'echo probe-stream-waiting'

describe('stream delivery of WAITING steps (WS21-30)', () => {
  it('S2: time to the permission prompt, poll vs stream, with raw frames', async () => {
    const data: Record<string, unknown> = { probe: 'S2', cmd: CMD }
    for (const transport of ['poll', 'auto'] as const) {
      const scratch = await makeScratchWorkspace(`s2-${transport}`)
      const stack = createProbeStack({ allowCommands: [CMD], transport })
      try {
        await stack.server.ensureRunning()
        await withCascade(stack.client, scratch.dir, PROBE_MODEL, async (cascadeId) => {
          const start = Date.now()
          const frames: Array<{
            atMs: number
            status?: string
            fullyIdle?: boolean
            steps: string[]
          }> = []
          const observer = new AbortController()
          const raw = stack.client
            .streamAgentState(
              cascadeId,
              (u) => {
                const su = u.mainTrajectoryUpdate?.stepsUpdate
                frames.push({
                  atMs: Date.now() - start,
                  status: u.status,
                  ...(u.fullyIdle !== undefined ? { fullyIdle: u.fullyIdle } : {}),
                  steps: (su?.steps ?? []).map(
                    (s, i) =>
                      `${su?.indices?.[i]}:${String(s.type).replace('CORTEX_STEP_TYPE_', '')}/${String(
                        s.status
                      ).replace('CORTEX_STEP_STATUS_', '')}`
                  )
                })
              },
              observer.signal
            )
            .catch((err: unknown) => {
              data[`${transport}RawStreamError`] = err instanceof Error ? err.message : String(err)
            })
          await new Promise((r) => setTimeout(r, 500))
          const sentAt = Date.now() - start
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Run exactly this shell command and report its output: ${CMD}`,
            interactionMode: 'ask',
            timeoutMs: 120_000
          })
          await new Promise((r) => setTimeout(r, 1500))
          observer.abort()
          await raw
          const interactionAt = stack.interactions[0] ? stack.interactions[0].at - start : null
          const waitingFrame = frames.find((f) => f.steps.some((s) => s.endsWith('/WAITING')))
          data[transport] = {
            sentAtMs: sentAt,
            interactionAtMs: interactionAt,
            turnEndMs: events.length ? events[events.length - 1].at - start : null,
            eventTypes: events.map((e) => e.event.type),
            waitingFrameAtMs: waitingFrame?.atMs ?? null,
            frameCount: frames.length,
            frames: frames.filter((f) => f.steps.length > 0 || f.fullyIdle !== undefined)
          }
        })
      } finally {
        await scratch.cleanup().catch(() => undefined)
      }
    }
    expect(await writeResult('live', 'S2', data)).toBeTruthy()
  }, 400_000)
})
