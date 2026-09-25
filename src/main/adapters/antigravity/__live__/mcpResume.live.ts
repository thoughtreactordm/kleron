import { randomBytes } from 'crypto'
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
import { startProbeMcpServer, type ProbeMcpServer } from './probeMcpServer'

interface TurnSummary {
  start: number
  end: number
  toolCalled: boolean
  toolCallEventNames: string[]
  text: string
  fatalErrors: TimedEvent[]
}

describe('A4: resumed cascade with a new server name', () => {
  const formatEvents = (
    events: TimedEvent[],
    start: number,
    end: number,
    toolCalled: boolean
  ): TurnSummary => ({
    start,
    end,
    toolCalled,
    toolCallEventNames: events.flatMap((e) => (e.event.type === 'tool_call' ? [e.event.name] : [])),
    text: events.map((e) => (e.event.type === 'text' ? e.event.content : '')).join(''),
    fatalErrors: events.filter((e) => e.event.type === 'error' && e.event.fatal)
  })

  it('A4: tools on the first turn after the server name changes', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('a4')
    const stack = createProbeStack({ allowCommands: [] })
    let serverA: ProbeMcpServer | null = null
    let serverB: ProbeMcpServer | null = null

    try {
      serverA = await startProbeMcpServer({
        serverName: `probe-a-${randomBytes(4).toString('hex')}`
      })
      serverB = await startProbeMcpServer({
        serverName: `probe-b-${randomBytes(4).toString('hex')}`
      })

      // Non-null locals so the closure below narrows cleanly.
      const a: ProbeMcpServer = serverA
      const b: ProbeMcpServer = serverB

      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()

          // Turn 1: attach ONLY server A, ask the model to call probe_echo via call_mcp_tool
          const t1Start = Date.now()
          const t1Events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Call the MCP tool probe_echo on the MCP server named "${a.serverName}" with text "turn1" via call_mcp_tool.`,
            interactionMode: 'auto-allow',
            maxGeneratorInvocations: 4,
            timeoutMs: 180_000,
            mcpEndpoints: [{ serverName: a.serverName, url: a.url, bearerToken: a.token }]
          })
          const t1End = Date.now()
          expect(t1Events.length).toBeGreaterThan(0)

          const toolCalledOnA = a.requests.some(
            (r) =>
              r.at >= t1Start &&
              r.at <= t1End &&
              r.rpcMethod === 'tools/call' &&
              r.toolName === 'probe_echo'
          )

          // Simulate resume reattach: loadTrajectory(cascadeId)
          let trajectoryLoaded: boolean | string = false
          if (typeof stack.client.loadTrajectory === 'function') {
            try {
              await stack.client.loadTrajectory(cascadeId)
              trajectoryLoaded = true
            } catch (err: unknown) {
              trajectoryLoaded = `error: ${err instanceof Error ? err.message : String(err)}`
            }
          } else {
            trajectoryLoaded = 'not reachable'
          }

          // Turn 2: attach ONLY server B, ask the model to call probe_echo via call_mcp_tool
          const t2Start = Date.now()
          const t2Events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Call the MCP tool probe_echo on the MCP server named "${b.serverName}" with text "turn2" via call_mcp_tool.`,
            interactionMode: 'auto-allow',
            maxGeneratorInvocations: 4,
            timeoutMs: 180_000,
            mcpEndpoints: [{ serverName: b.serverName, url: b.url, bearerToken: b.token }]
          })
          const t2End = Date.now()
          expect(t2Events.length).toBeGreaterThan(0)

          const toolCalledOnB = b.requests.some(
            (r) =>
              r.at >= t2Start &&
              r.at <= t2End &&
              r.rpcMethod === 'tools/call' &&
              r.toolName === 'probe_echo'
          )

          const aContactedDuringTurn2 = a.requests.some((r) => r.at >= t2Start && r.at <= t2End)

          const bFirstRequest = b.requests.find((r) => r.at >= t2Start)
          const bHandshakeMs = bFirstRequest ? bFirstRequest.at - t2Start : null

          const verdict = toolCalledOnB
            ? 'new-name-works-on-first-turn'
            : 'new-name-missing-on-first-turn'

          await writeResult('live', 'A4', {
            probe: 'A4',
            model: PROBE_MODEL,
            serverA: a.serverName,
            serverB: b.serverName,
            trajectoryLoaded,
            turn1: {
              toolCalledOnA,
              summary: formatEvents(t1Events, t1Start, t1End, toolCalledOnA)
            },
            turn2: {
              toolCalledOnB,
              aContactedDuringTurn2,
              bHandshakeMs,
              summary: formatEvents(t2Events, t2Start, t2End, toolCalledOnB)
            },
            verdict,
            requestLogA: a.requests.map((r) => ({
              at: r.at,
              rpcMethod: r.rpcMethod,
              toolName: r.toolName
            })),
            requestLogB: b.requests.map((r) => ({
              at: r.at,
              rpcMethod: r.rpcMethod,
              toolName: r.toolName
            }))
          })
        }
      )
    } finally {
      await serverA?.close().catch(() => undefined)
      await serverB?.close().catch(() => undefined)
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)
})
