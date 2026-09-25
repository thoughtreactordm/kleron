import { describe, it, expect } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  pollForStepType,
  writeResult,
  PROBE_MODEL,
  type TimedEvent
} from './harness'
import { startProbeMcpServer } from './probeMcpServer'

interface TurnSummary {
  start: number
  end: number
  toolCalled: boolean
  toolCallEventNames: string[]
  text: string
  fatalErrors: TimedEvent[]
}

describe('A: MCP attachment', () => {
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

  it('A1: tools on turn 1 vs turn 2 of a new cascade', async () => {
    const ws = await makeScratchWorkspace('a1')
    const probe = await startProbeMcpServer()
    const stack = createProbeStack({ allowCommands: [] })

    try {
      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        expect(cascadeId).toBeTruthy()

        const mcpEndpoints = [
          { serverName: probe.serverName, url: probe.url, bearerToken: probe.token }
        ]
        const echoPrompt = (label: string): string =>
          `Use the call_mcp_tool tool to call the tool probe_echo on the MCP server named "${probe.serverName}" with text "${label}". If call_mcp_tool is not available to you, reply with exactly NO_TOOL and nothing else.`

        const t1Start = Date.now()
        const t1Events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: echoPrompt('a1-turn1'),
          interactionMode: 'ask',
          maxGeneratorInvocations: 4,
          timeoutMs: 180_000,
          mcpEndpoints
        })
        const t1End = Date.now()
        expect(t1Events.length).toBeGreaterThan(0)
        const t1ToolCalled = probe.requests.some(
          (r) =>
            r.at >= t1Start &&
            r.at <= t1End &&
            r.rpcMethod === 'tools/call' &&
            r.toolName === 'probe_echo'
        )

        const t2Start = Date.now()
        const t2Events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: echoPrompt('a1-turn2'),
          interactionMode: 'ask',
          maxGeneratorInvocations: 4,
          timeoutMs: 180_000,
          mcpEndpoints
        })
        const t2End = Date.now()
        expect(t2Events.length).toBeGreaterThan(0)
        const t2ToolCalled = probe.requests.some(
          (r) =>
            r.at >= t2Start &&
            r.at <= t2End &&
            r.rpcMethod === 'tools/call' &&
            r.toolName === 'probe_echo'
        )

        await writeResult('live', 'A1', {
          probe: 'A1',
          model: PROBE_MODEL,
          serverName: probe.serverName,
          turn1: formatEvents(t1Events, t1Start, t1End, t1ToolCalled),
          turn2: formatEvents(t2Events, t2Start, t2End, t2ToolCalled),
          requestLog: probe.requests.map((r) => ({
            at: r.at,
            httpMethod: r.httpMethod,
            rpcMethod: r.rpcMethod,
            toolName: r.toolName
          }))
        })
      })
    } finally {
      await probe.close()
      await ws.cleanup()
    }
  }, 600_000)

  it('A2: MCP handshake timing vs first model step', async () => {
    const ws = await makeScratchWorkspace('a2')
    const probe = await startProbeMcpServer()
    const stack = createProbeStack({ allowCommands: [] })

    try {
      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        expect(cascadeId).toBeTruthy()

        const mcpEndpoints = [
          { serverName: probe.serverName, url: probe.url, bearerToken: probe.token }
        ]
        const pollPromise = pollForStepType(
          stack.client,
          cascadeId,
          0,
          'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
          180_000
        )

        const sentAt = Date.now()
        const events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: 'Reply with exactly the word READY.',
          interactionMode: 'ask',
          maxGeneratorInvocations: 2,
          timeoutMs: 180_000,
          mcpEndpoints
        })
        const turnEnd = Date.now()
        expect(events.length).toBeGreaterThan(0)

        const firstPlannerStepAt = await pollPromise
        const firstMcpRequestAt =
          probe.requests.length > 0 ? Math.min(...probe.requests.map((r) => r.at)) : null
        const handshakeBeforeFirstStep =
          firstMcpRequestAt !== null && firstPlannerStepAt !== null
            ? firstMcpRequestAt <= firstPlannerStepAt
            : null

        await writeResult('live', 'A2', {
          probe: 'A2',
          sentAt,
          firstMcpRequestAt,
          firstPlannerStepAt,
          turnEnd,
          handshakeBeforeFirstStep,
          msSendToHandshake: firstMcpRequestAt !== null ? firstMcpRequestAt - sentAt : null,
          msSendToFirstStep: firstPlannerStepAt !== null ? firstPlannerStepAt - sentAt : null,
          requestLog: probe.requests.map((r) => ({
            at: r.at,
            httpMethod: r.httpMethod,
            rpcMethod: r.rpcMethod,
            toolName: r.toolName
          }))
        })
      })
    } finally {
      await probe.close()
      await ws.cleanup()
    }
  }, 600_000)

  it('A3: handshake-then-cancel warm-up, then turn 2', async () => {
    const ws = await makeScratchWorkspace('a3')
    const probe = await startProbeMcpServer()
    const stack = createProbeStack({ allowCommands: [] })

    try {
      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        expect(cascadeId).toBeTruthy()

        const mcpEndpoints = [
          { serverName: probe.serverName, url: probe.url, bearerToken: probe.token }
        ]
        const warmSentAt = Date.now()

        stack.client
          .sendUserCascadeMessage({
            cascadeId,
            text: 'Reply with exactly the word READY.',
            modelKeyOrEnum: PROBE_MODEL,
            blocking: false,
            maxGeneratorInvocations: 1,
            interactionMode: 'ask',
            userInteractionTimeoutSeconds: 30,
            toolOutputMaxBytes: 48000,
            mcpEndpoints
          })
          .catch(() => {})

        const pollStart = Date.now()
        let handshakeAt: number | null = null
        while (Date.now() - pollStart < 60_000) {
          if (probe.requests.length > 0) {
            handshakeAt = Date.now()
            break
          }
          await new Promise((r) => setTimeout(r, 100))
        }

        await stack.client.cancelInvocation(cascadeId, true)
        const cancelledAt = Date.now()

        await new Promise((r) => setTimeout(r, 3000))

        const warmStepsRes = await stack.client.getCascadeTrajectorySteps(cascadeId, 0)
        const warmSteps =
          warmStepsRes?.steps?.map((s) => ({ type: s.type, status: s.status })) ?? []

        const t2Start = Date.now()
        const echoPrompt = `Use the call_mcp_tool tool to call the tool probe_echo on the MCP server named "${probe.serverName}" with text "a3-turn2". If call_mcp_tool is not available to you, reply with exactly NO_TOOL and nothing else.`
        const t2Events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage: echoPrompt,
          interactionMode: 'ask',
          maxGeneratorInvocations: 4,
          timeoutMs: 180_000,
          mcpEndpoints
        })
        const t2End = Date.now()
        expect(t2Events.length).toBeGreaterThan(0)
        const t2ToolCalled = probe.requests.some(
          (r) =>
            r.at >= t2Start &&
            r.at <= t2End &&
            r.rpcMethod === 'tools/call' &&
            r.toolName === 'probe_echo'
        )

        await writeResult('live', 'A3', {
          probe: 'A3',
          warmSentAt,
          handshakeAt,
          cancelledAt,
          msToHandshake: handshakeAt !== null ? handshakeAt - warmSentAt : null,
          warmSteps,
          plannerStepBeforeCancel: warmSteps.some(
            (s) => s.type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE'
          ),
          turn2: formatEvents(t2Events, t2Start, t2End, t2ToolCalled),
          requestLog: probe.requests.map((r) => ({
            at: r.at,
            httpMethod: r.httpMethod,
            rpcMethod: r.rpcMethod,
            toolName: r.toolName
          }))
        })
      })
    } finally {
      await probe.close()
      await ws.cleanup()
    }
  }, 600_000)

  // A1 as first run was confounded twice: its prompt offered a NO_TOOL escape
  // hatch the model repeated on turn 2, and the deny-all handler blocked the
  // MCP call itself (MCP calls park for permission under 'ask'). A1b drops the
  // escape hatch and auto-allows, so the probe server's log is the only signal.
  it('A1b: tools on turn 1 vs turn 2, no escape hatch, MCP allowed', async () => {
    const ws = await makeScratchWorkspace('a1b')
    const probe = await startProbeMcpServer()
    const stack = createProbeStack({ allowCommands: [] })
    try {
      await withCascade(stack.client, ws.dir, PROBE_MODEL, async (cascadeId) => {
        const mcpEndpoints = [
          { serverName: probe.serverName, url: probe.url, bearerToken: probe.token }
        ]
        const turn = async (label: string): Promise<ReturnType<typeof formatEvents>> => {
          const start = Date.now()
          const events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Call the MCP tool probe_echo on the MCP server named "${probe.serverName}" with text "${label}".`,
            interactionMode: 'auto-allow',
            maxGeneratorInvocations: 4,
            timeoutMs: 180_000,
            mcpEndpoints
          })
          const end = Date.now()
          const called = probe.requests.some(
            (r) =>
              r.at >= start &&
              r.at <= end &&
              r.rpcMethod === 'tools/call' &&
              r.toolName === 'probe_echo'
          )
          return formatEvents(events, start, end, called)
        }
        const turn1 = await turn('a1b-turn1')
        const turn2 = await turn('a1b-turn2')
        await writeResult('live', 'A1b', {
          probe: 'A1b',
          model: PROBE_MODEL,
          turn1,
          turn2,
          requestLog: probe.requests.map((r) => ({
            at: r.at,
            rpcMethod: r.rpcMethod,
            toolName: r.toolName
          }))
        })
      })
    } finally {
      await probe.close()
      await ws.cleanup()
    }
  }, 600_000)
})
