// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as os from 'os'
import { request } from 'http'

vi.mock('electron', (): { app: { getPath: () => string; getVersion: () => string } } => ({
  app: {
    getPath: (): string => os.tmpdir(),
    getVersion: (): string => '0.0.0-test'
  }
}))
vi.mock(
  '../windowBroadcast',
  (): { broadcast: ReturnType<typeof vi.fn>; onBroadcast: () => () => void } => ({
    broadcast: vi.fn(),
    onBroadcast: (): (() => void) => (): void => {}
  })
)

import { MAX_REQUEST_BODY_BYTES, kleronMcpService as svc } from '../KleronMcpService'

const CAP = 1024

type Internals = { maxRequestBodyBytes: number }

interface Reply {
  status: number
  body: string
  /** The server closed the socket rather than holding it open. */
  closed: boolean
}

/**
 * POST `chunks` to `url`. With `declareLength` the body goes out with a
 * Content-Length; otherwise chunked, and the request is never ended after the
 * chunks, so a reply can only come from the server cutting the read short.
 */
function post(
  url: string,
  chunks: string[],
  opts: { declareLength?: boolean; end?: boolean } = {}
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const total = chunks.reduce((n, c) => n + Buffer.byteLength(c), 0)
    const req = request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...(opts.declareLength && { 'Content-Length': String(total) })
      }
    })
    req.on('response', (res) => {
      let body = ''
      res.setEncoding('utf-8')
      res.on('data', (c: string) => (body += c))
      res.on('end', () => {
        const socket = res.socket
        if (!socket || socket.destroyed)
          return resolve({ status: res.statusCode ?? 0, body, closed: true })
        socket.once('close', () => resolve({ status: res.statusCode ?? 0, body, closed: true }))
        // Keep-alive sockets stay open; report that instead of hanging the test.
        setTimeout(() => resolve({ status: res.statusCode ?? 0, body, closed: false }), 500)
      })
    })
    // The server may close while we're still writing an oversized body.
    req.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code !== 'EPIPE' && err.code !== 'ECONNRESET') reject(err)
    })
    for (const c of chunks) req.write(c)
    if (opts.end !== false) req.end()
  })
}

describe('KleronMcpService — request body cap', (): void => {
  beforeEach((): void => {
    ;(svc as unknown as Internals).maxRequestBodyBytes = CAP
  })
  afterEach(async (): Promise<void> => {
    ;(svc as unknown as Internals).maxRequestBodyBytes = MAX_REQUEST_BODY_BYTES
    await svc.stopAll()
  })

  it('caps generously enough for large artifacts and wiki docs', (): void => {
    expect(MAX_REQUEST_BODY_BYTES).toBeGreaterThanOrEqual(32 * 1024 * 1024)
  })

  it('refuses a gate POST whose declared Content-Length is over the cap', async (): Promise<void> => {
    const handler = vi.fn((): string => '{}')
    const gate = await svc.openGate(handler)
    const reply = await post(gate.url, ['x'.repeat(CAP + 1)], { declareLength: true })
    expect(reply.status).toBe(413)
    expect(JSON.parse(reply.body)).toMatchObject({
      jsonrpc: '2.0',
      error: { code: -32000, message: expect.stringContaining(`${CAP} bytes`) },
      id: null
    })
    expect(reply.closed).toBe(true)
    expect(handler).not.toHaveBeenCalled()
    gate.close()
  })

  it('stops reading a chunked MCP body as soon as it passes the cap', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'conv-big',
      brand: 'claude',
      transport: 'stream-session',
      terminalId: 'stream:conv-big'
    })
    // Never ended: a 413 here proves the server answered mid-upload.
    const reply = await post(ep.url, ['{"a":"', 'x'.repeat(CAP)], { end: false })
    expect(reply.status).toBe(413)
    expect(JSON.parse(reply.body).error.code).toBe(-32000)
    expect(reply.closed).toBe(true)
  })

  it('handles an under-cap gate POST normally', async (): Promise<void> => {
    const handler = vi.fn((): string => '{"ok":true}')
    const gate = await svc.openGate(handler)
    const reply = await post(gate.url, [JSON.stringify({ tool: 'Bash' })])
    expect(reply.status).toBe(200)
    expect(reply.body).toBe('{"ok":true}')
    expect(handler).toHaveBeenCalledWith({ tool: 'Bash' }, undefined)
    gate.close()
  })

  it('handles an under-cap MCP request normally', async (): Promise<void> => {
    const ep = await svc.issueSession({
      conversationId: 'conv-small',
      brand: 'claude',
      transport: 'stream-session',
      terminalId: 'stream:conv-small'
    })
    const reply = await post(ep.url, [JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })])
    expect(reply.status).toBe(200)
    expect(JSON.parse(reply.body)).toMatchObject({ jsonrpc: '2.0', id: 1, result: {} })
  })
})
