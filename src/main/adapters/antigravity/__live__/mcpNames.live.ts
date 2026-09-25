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
import { startProbeMcpServer, type ProbeMcpServer, type ProbeRequest } from './probeMcpServer'

interface TurnSummary {
  start: number
  end: number
  toolCalled: boolean
  toolCallEventNames: string[]
  text: string
  fatalErrors: TimedEvent[]
}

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

function requestCarriesToken(req: ProbeRequest, token: string): boolean {
  if (!token) return false
  for (const [key, val] of Object.entries(req.query)) {
    if (key.includes(token) || val.includes(token)) return true
  }
  for (const [key, val] of Object.entries(req.headers)) {
    if (key.includes(token)) return true
    if (typeof val === 'string' && val.includes(token)) return true
    if (Array.isArray(val) && val.some((v) => v.includes(token))) return true
  }
  return false
}

function maskToken(str: string, token: string): string {
  if (!token) return str
  return str.split(token).join('<token>')
}

function sanitizeHeaders(
  headers: Record<string, string | string[] | undefined>,
  token: string
): Record<string, string | string[] | undefined> {
  const result: Record<string, string | string[] | undefined> = {}
  for (const [key, val] of Object.entries(headers)) {
    if (typeof val === 'string') {
      result[key] = maskToken(val, token)
    } else if (Array.isArray(val)) {
      result[key] = val.map((v) => maskToken(v, token))
    } else {
      result[key] = val
    }
  }
  return result
}

function sanitizeQuery(query: Record<string, string>, token: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, val] of Object.entries(query)) {
    result[maskToken(key, token)] = maskToken(val, token)
  }
  return result
}

describe('A5/A6/A7: MCP server names and auth', () => {
  let a5ProbeServerRequests: ProbeRequest[] = []
  let a5ProbeServerToken = ''

  it('A5: server name reused across two turns', async (): Promise<void> => {
    const ws = await makeScratchWorkspace('a5')
    const stack = createProbeStack({ allowCommands: [] })
    let serverS: ProbeMcpServer | null = null

    try {
      serverS = await startProbeMcpServer({
        serverName: `probe-s-${randomBytes(4).toString('hex')}`
      })
      const s: ProbeMcpServer = serverS

      await withCascade(
        stack.client,
        ws.dir,
        PROBE_MODEL,
        async (cascadeId: string): Promise<void> => {
          expect(cascadeId).toBeTruthy()

          // Turn 1: attach S and ask model to call probe_echo
          const t1Start = Date.now()
          const t1Events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Call the MCP tool probe_echo on the MCP server named "${s.serverName}" with text "turn1" via call_mcp_tool.`,
            interactionMode: 'auto-allow',
            maxGeneratorInvocations: 4,
            timeoutMs: 180_000,
            mcpEndpoints: [{ serverName: s.serverName, url: s.url, bearerToken: s.token }]
          })
          const t1End = Date.now()

          const t1ToolsCall = s.requests.filter(
            (r) => r.at >= t1Start && r.at <= t1End && r.rpcMethod === 'tools/call'
          )
          const toolCalledOnSTurn1 = t1ToolsCall.some((r) => r.toolName === 'probe_echo')
          const t1FirstRequest = s.requests.find((r) => r.at >= t1Start && r.at <= t1End)
          const t1MsSendToFirstRequest = t1FirstRequest ? t1FirstRequest.at - t1Start : null
          const t1InitializeCount = s.requests.filter(
            (r) => r.at >= t1Start && r.at <= t1End && r.rpcMethod === 'initialize'
          ).length

          // Turn 2: re-attach S and ask model to call probe_echo with turn2
          const t2Start = Date.now()
          const t2Events = await runTurn(stack.protocol, {
            cascadeId,
            modelKeyOrEnum: PROBE_MODEL,
            userMessage: `Call the MCP tool probe_echo on the MCP server named "${s.serverName}" with text "turn2" via call_mcp_tool.`,
            interactionMode: 'auto-allow',
            maxGeneratorInvocations: 4,
            timeoutMs: 180_000,
            mcpEndpoints: [{ serverName: s.serverName, url: s.url, bearerToken: s.token }]
          })
          const t2End = Date.now()

          const t2ToolsCall = s.requests.filter(
            (r) => r.at >= t2Start && r.at <= t2End && r.rpcMethod === 'tools/call'
          )
          const toolCalledOnSTurn2 = t2ToolsCall.some((r) => r.toolName === 'probe_echo')
          const t2FirstRequest = s.requests.find((r) => r.at >= t2Start && r.at <= t2End)
          const t2MsSendToFirstRequest = t2FirstRequest ? t2FirstRequest.at - t2Start : null
          const t2InitializeCount = s.requests.filter(
            (r) => r.at >= t2Start && r.at <= t2End && r.rpcMethod === 'initialize'
          ).length

          // Record for A7 consumption
          a5ProbeServerRequests = [...s.requests]
          a5ProbeServerToken = s.token

          const connectionReused = t2InitializeCount === 0

          await writeResult('live', 'A5', {
            probe: 'A5',
            model: PROBE_MODEL,
            serverName: s.serverName,
            turn1: {
              toolCalledOnS: toolCalledOnSTurn1,
              toolsCallCount: t1ToolsCall.length,
              toolsCall: t1ToolsCall.map((r) => ({ at: r.at, toolName: r.toolName })),
              msSendToFirstRequest: t1MsSendToFirstRequest,
              initializeCount: t1InitializeCount,
              summary: formatEvents(t1Events, t1Start, t1End, toolCalledOnSTurn1)
            },
            turn2: {
              toolCalledOnS: toolCalledOnSTurn2,
              toolsCallCount: t2ToolsCall.length,
              toolsCall: t2ToolsCall.map((r) => ({ at: r.at, toolName: r.toolName })),
              msSendToFirstRequest: t2MsSendToFirstRequest,
              initializeCount: t2InitializeCount,
              summary: formatEvents(t2Events, t2Start, t2End, toolCalledOnSTurn2)
            },
            connectionReused,
            verdict: connectionReused ? 'connection-reused' : 'reconnected-each-turn',
            requestLog: s.requests.map((r) => ({
              at: r.at,
              httpMethod: r.httpMethod,
              rpcMethod: r.rpcMethod,
              toolName: r.toolName
            }))
          })
        }
      )
    } finally {
      await serverS?.close().catch(() => undefined)
      await ws.cleanup().catch(() => undefined)
    }
  }, 600_000)

  it('A6: two concurrent cascades, distinct servers', async (): Promise<void> => {
    const ws1 = await makeScratchWorkspace('a6-1')
    const ws2 = await makeScratchWorkspace('a6-2')
    const stack = createProbeStack({ allowCommands: [] })
    let serverP: ProbeMcpServer | null = null
    let serverQ: ProbeMcpServer | null = null

    try {
      serverP = await startProbeMcpServer({
        serverName: `probe-p-${randomBytes(4).toString('hex')}`
      })
      serverQ = await startProbeMcpServer({
        serverName: `probe-q-${randomBytes(4).toString('hex')}`
      })
      const p: ProbeMcpServer = serverP
      const q: ProbeMcpServer = serverQ

      await withCascade(
        stack.client,
        ws1.dir,
        PROBE_MODEL,
        async (cascadeId1: string): Promise<void> => {
          expect(cascadeId1).toBeTruthy()

          await withCascade(
            stack.client,
            ws2.dir,
            PROBE_MODEL,
            async (cascadeId2: string): Promise<void> => {
              expect(cascadeId2).toBeTruthy()

              let c1Start = 0
              let c1End = 0
              let c2Start = 0
              let c2End = 0

              const turn1Promise = (async (): Promise<TimedEvent[]> => {
                c1Start = Date.now()
                const events = await runTurn(stack.protocol, {
                  cascadeId: cascadeId1,
                  modelKeyOrEnum: PROBE_MODEL,
                  userMessage: `Call the MCP tool probe_echo on the MCP server named "${p.serverName}" with text "turnA6-1" via call_mcp_tool.`,
                  interactionMode: 'auto-allow',
                  maxGeneratorInvocations: 4,
                  timeoutMs: 180_000,
                  mcpEndpoints: [{ serverName: p.serverName, url: p.url, bearerToken: p.token }]
                })
                c1End = Date.now()
                return events
              })()

              const turn2Promise = (async (): Promise<TimedEvent[]> => {
                c2Start = Date.now()
                const events = await runTurn(stack.protocol, {
                  cascadeId: cascadeId2,
                  modelKeyOrEnum: PROBE_MODEL,
                  userMessage: `Call the MCP tool probe_echo on the MCP server named "${q.serverName}" with text "turnA6-2" via call_mcp_tool.`,
                  interactionMode: 'auto-allow',
                  maxGeneratorInvocations: 4,
                  timeoutMs: 180_000,
                  mcpEndpoints: [{ serverName: q.serverName, url: q.url, bearerToken: q.token }]
                })
                c2End = Date.now()
                return events
              })()

              const [c1Events, c2Events] = await Promise.all([turn1Promise, turn2Promise])

              const toolCalledOnP = p.requests.some(
                (r) =>
                  r.at >= c1Start &&
                  r.at <= c1End &&
                  r.rpcMethod === 'tools/call' &&
                  r.toolName === 'probe_echo'
              )
              const toolCalledOnQ = q.requests.some(
                (r) =>
                  r.at >= c2Start &&
                  r.at <= c2End &&
                  r.rpcMethod === 'tools/call' &&
                  r.toolName === 'probe_echo'
              )

              const pReceivedQTokenInC2Window = p.requests.some(
                (r) => r.at >= c2Start && r.at <= c2End && requestCarriesToken(r, q.token)
              )
              const qReceivedPTokenInC1Window = q.requests.some(
                (r) => r.at >= c1Start && r.at <= c1End && requestCarriesToken(r, p.token)
              )
              const pReceivedQTokenAnytime = p.requests.some((r) => requestCarriesToken(r, q.token))
              const qReceivedPTokenAnytime = q.requests.some((r) => requestCarriesToken(r, p.token))
              const crossTalkDetected =
                pReceivedQTokenInC2Window ||
                qReceivedPTokenInC1Window ||
                pReceivedQTokenAnytime ||
                qReceivedPTokenAnytime

              await writeResult('live', 'A6', {
                probe: 'A6',
                model: PROBE_MODEL,
                serverP: p.serverName,
                serverQ: q.serverName,
                cascade1: {
                  cascadeId: cascadeId1,
                  start: c1Start,
                  end: c1End,
                  toolCalledOnP,
                  summary: formatEvents(c1Events, c1Start, c1End, toolCalledOnP)
                },
                cascade2: {
                  cascadeId: cascadeId2,
                  start: c2Start,
                  end: c2End,
                  toolCalledOnQ,
                  summary: formatEvents(c2Events, c2Start, c2End, toolCalledOnQ)
                },
                toolsCallOnP: p.requests
                  .filter((r) => r.rpcMethod === 'tools/call')
                  .map((r) => ({ at: r.at, toolName: r.toolName })),
                toolsCallOnQ: q.requests
                  .filter((r) => r.rpcMethod === 'tools/call')
                  .map((r) => ({ at: r.at, toolName: r.toolName })),
                tokenIsolation: {
                  pReceivedQTokenInC2Window,
                  qReceivedPTokenInC1Window,
                  pReceivedQTokenAnytime,
                  qReceivedPTokenAnytime,
                  crossTalkDetected
                },
                requestLogP: p.requests.map((r) => ({
                  at: r.at,
                  httpMethod: r.httpMethod,
                  rpcMethod: r.rpcMethod,
                  toolName: r.toolName
                })),
                requestLogQ: q.requests.map((r) => ({
                  at: r.at,
                  httpMethod: r.httpMethod,
                  rpcMethod: r.rpcMethod,
                  toolName: r.toolName
                }))
              })
            }
          )
        }
      )
    } finally {
      await serverP?.close().catch(() => undefined)
      await serverQ?.close().catch(() => undefined)
      await ws1.cleanup().catch(() => undefined)
      await ws2.cleanup().catch(() => undefined)
    }
  }, 600_000)

  it('A7: auth carrier', async (): Promise<void> => {
    let requests: ProbeRequest[] = a5ProbeServerRequests
    let token: string = a5ProbeServerToken
    let ws: { dir: string; cleanup(): Promise<void> } | null = null
    let server: ProbeMcpServer | null = null

    try {
      if (requests.length === 0 || !token) {
        ws = await makeScratchWorkspace('a7')
        server = await startProbeMcpServer({
          serverName: `probe-a7-${randomBytes(4).toString('hex')}`
        })
        const s: ProbeMcpServer = server
        token = s.token
        const stack = createProbeStack({ allowCommands: [] })
        await withCascade(
          stack.client,
          ws.dir,
          PROBE_MODEL,
          async (cascadeId: string): Promise<void> => {
            expect(cascadeId).toBeTruthy()
            await runTurn(stack.protocol, {
              cascadeId,
              modelKeyOrEnum: PROBE_MODEL,
              userMessage: `Call the MCP tool probe_echo on the MCP server named "${s.serverName}" with text "a7" via call_mcp_tool.`,
              interactionMode: 'auto-allow',
              maxGeneratorInvocations: 4,
              timeoutMs: 180_000,
              mcpEndpoints: [{ serverName: s.serverName, url: s.url, bearerToken: s.token }]
            })
          }
        )
        requests = [...s.requests]
      }

      const hasQueryToken = requests.some((r) =>
        Object.entries(r.query).some(([k, v]) => k.includes(token) || v.includes(token))
      )
      const hasAuthHeaderToken = requests.some((r) => {
        const auth = r.headers['authorization']
        if (typeof auth === 'string' && auth.includes(token)) return true
        if (Array.isArray(auth) && auth.some((v) => v.includes(token))) return true
        return false
      })
      const hasAnyHeaderToken = requests.some((r) =>
        Object.entries(r.headers).some(([k, v]) => {
          if (k.includes(token)) return true
          if (typeof v === 'string' && v.includes(token)) return true
          if (Array.isArray(v) && v.some((item) => item.includes(token))) return true
          return false
        })
      )

      let carrier: 'query' | 'authorization' | 'both' | 'neither'
      if (hasQueryToken && (hasAuthHeaderToken || hasAnyHeaderToken)) {
        carrier = 'both'
      } else if (hasQueryToken) {
        carrier = 'query'
      } else if (hasAuthHeaderToken || hasAnyHeaderToken) {
        carrier = 'authorization'
      } else {
        carrier = 'neither'
      }

      const sampleRequests = requests.slice(0, 3).map((r) => ({
        at: r.at,
        httpMethod: r.httpMethod,
        rpcMethod: r.rpcMethod,
        toolName: r.toolName,
        headers: sanitizeHeaders(r.headers, token),
        query: sanitizeQuery(r.query, token)
      }))

      await writeResult('live', 'A7', {
        probe: 'A7',
        model: PROBE_MODEL,
        carrier,
        hasQueryToken,
        hasAuthHeaderToken,
        hasAnyHeaderToken,
        sampleRequests,
        totalRequests: requests.length
      })
    } finally {
      await server?.close().catch(() => undefined)
      await ws?.cleanup().catch(() => undefined)
    }
  }, 600_000)
})
