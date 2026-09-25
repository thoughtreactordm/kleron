import { createServer, type IncomingMessage, type ServerResponse } from 'http'
import { randomBytes } from 'crypto'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

export interface ProbeRequest {
  at: number // Date.now() when the HTTP request arrived
  httpMethod: string // 'POST', 'GET', ...
  rpcMethod: string | null // JSON-RPC body.method, e.g. 'initialize', 'notifications/initialized', 'tools/list', 'tools/call'
  toolName: string | null // body.params.name when rpcMethod === 'tools/call'
  headers: Record<string, string | string[] | undefined>
  query: Record<string, string>
}

export interface ProbeMcpServer {
  serverName: string
  url: string // `http://127.0.0.1:${port}/mcp`
  token: string
  requests: ProbeRequest[]
  close(): Promise<void>
}

function extractRpcInfo(msg: unknown): { rpcMethod: string | null; toolName: string | null } {
  if (
    msg &&
    typeof msg === 'object' &&
    'method' in msg &&
    typeof (msg as Record<string, unknown>).method === 'string'
  ) {
    const rpcMethod = (msg as Record<string, unknown>).method as string
    let toolName: string | null = null
    if (rpcMethod === 'tools/call') {
      const params = (msg as Record<string, unknown>).params
      if (
        params &&
        typeof params === 'object' &&
        'name' in params &&
        typeof (params as Record<string, unknown>).name === 'string'
      ) {
        toolName = (params as Record<string, unknown>).name as string
      }
    }
    return { rpcMethod, toolName }
  }
  return { rpcMethod: null, toolName: null }
}

function readJsonBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      if (!chunks.length) return resolve(undefined)
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf-8')))
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

async function handleHttpRequest(
  req: IncomingMessage,
  res: ServerResponse,
  port: number,
  requests: ProbeRequest[]
): Promise<void> {
  const at = Date.now()
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`)
  const query: Record<string, string> = {}
  for (const [key, value] of url.searchParams.entries()) {
    query[key] = value
  }

  if (req.method !== 'POST') {
    requests.push({
      at,
      httpMethod: req.method ?? '',
      rpcMethod: null,
      toolName: null,
      headers: req.headers,
      query
    })
    res.writeHead(405, { Allow: 'POST' }).end()
    return
  }

  let body: unknown
  try {
    body = await readJsonBody(req)
  } catch {
    requests.push({
      at,
      httpMethod: req.method ?? '',
      rpcMethod: null,
      toolName: null,
      headers: req.headers,
      query
    })
    if (!res.headersSent) {
      res.writeHead(400, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32700, message: 'Parse error' },
          id: null
        })
      )
    }
    return
  }

  if (Array.isArray(body)) {
    if (body.length === 0) {
      requests.push({
        at,
        httpMethod: req.method ?? '',
        rpcMethod: null,
        toolName: null,
        headers: req.headers,
        query
      })
    } else {
      for (const item of body) {
        const { rpcMethod, toolName } = extractRpcInfo(item)
        requests.push({
          at,
          httpMethod: req.method ?? '',
          rpcMethod,
          toolName,
          headers: req.headers,
          query
        })
      }
    }
  } else {
    const { rpcMethod, toolName } = extractRpcInfo(body)
    requests.push({
      at,
      httpMethod: req.method ?? '',
      rpcMethod,
      toolName,
      headers: req.headers,
      query
    })
  }

  try {
    const mcp = new McpServer({ name: 'probe', version: '0.0.0' })
    mcp.registerTool(
      'probe_echo',
      {
        description: 'Echo text back',
        inputSchema: { text: z.string() }
      },
      async ({ text }) => {
        return { content: [{ type: 'text', text }] }
      }
    )
    mcp.registerTool(
      'probe_slow',
      {
        description: 'Wait specified seconds and return slow-done',
        inputSchema: { seconds: z.number() }
      },
      async ({ seconds }) => {
        await new Promise((resolve) => setTimeout(resolve, seconds * 1000))
        return { content: [{ type: 'text', text: 'slow-done' }] }
      }
    )

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    })
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, body)
  } catch {
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal error' },
          id: null
        })
      )
    }
  }
}

export async function startProbeMcpServer(opts?: {
  serverName?: string
  token?: string
}): Promise<ProbeMcpServer> {
  const serverName = opts?.serverName ?? `probe-${randomBytes(4).toString('hex')}`
  const token = opts?.token ?? randomBytes(16).toString('hex')
  const requests: ProbeRequest[] = []

  let port = 0
  const server = createServer((req, res) => {
    void handleHttpRequest(req, res, port, requests)
  })
  server.requestTimeout = 0

  await new Promise<void>((resolve, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      resolve()
    })
  })

  const addr = server.address()
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to obtain server address')
  }
  port = addr.port
  const url = `http://127.0.0.1:${port}/mcp`

  return {
    serverName,
    url,
    token,
    requests,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
    }
  }
}
