import path from 'path'
import net from 'net'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeMessage, MessageStream, type JsonRpcMessage } from './jsonRpc'
import {
  StdioTransport,
  TcpTransport,
  type LspTransport,
  type TransportCloseEvent
} from './transport'

/**
 * The transports move bytes; these prove they move the *same* bytes, framed the
 * same way, whether the far end is a pipe or a socket — driven by the real stub
 * server so the framing and process/socket teardown run for real.
 */

const FIXTURE = path.join(__dirname, '__fixtures__', 'stubLanguageServer.cjs')

function startTcpStub(): Promise<{ proc: ChildProcessWithoutNullStreams; port: number }> {
  const proc = spawn(process.execPath, [FIXTURE, '--tcp', '0'])
  return new Promise((resolve, reject) => {
    let seen = ''
    const timer = setTimeout(() => reject(new Error('stub never listened')), 5000)
    const onData = (chunk: Buffer): void => {
      seen += chunk.toString('utf-8')
      const match = /LISTENING (\d+)/.exec(seen)
      if (!match) return
      clearTimeout(timer)
      proc.stdout.off('data', onData)
      resolve({ proc, port: Number(match[1]) })
    }
    proc.stdout.on('data', onData)
    proc.on('exit', () => {
      clearTimeout(timer)
      reject(new Error('stub exited before listening'))
    })
  })
}

/**
 * Drive an `initialize` request through `transport` and resolve with its
 * response, decoded off `onData` by the same `MessageStream` the manager uses.
 */
function roundTripInitialize(transport: LspTransport): Promise<JsonRpcMessage> {
  const stream = new MessageStream()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no response')), 5000)
    transport.onData((chunk) => {
      for (const message of stream.append(chunk)) {
        if (message.id === 1) {
          clearTimeout(timer)
          resolve(message)
        }
      }
    })
    transport.onClose((event) => reject(new Error(`closed early: ${event.reason}`)))
    transport.write(
      encodeMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { processId: null } })
    )
  })
}

let stub: ChildProcessWithoutNullStreams | null = null
let transport: LspTransport | null = null

afterEach(() => {
  transport?.close()
  transport = null
  stub?.kill('SIGKILL')
  stub = null
})

describe('TcpTransport', () => {
  it('round-trips a framed message against the stub over a socket', async () => {
    const started = await startTcpStub()
    stub = started.proc
    transport = new TcpTransport({ port: started.port, logTag: 'stub-tcp' })

    const response = await roundTripInitialize(transport)
    expect(response.id).toBe(1)
    expect((response.result as { capabilities: unknown }).capabilities).toBeTruthy()
  })

  it('reports a refused connection as a failed-to-start close, without throwing', async () => {
    // Nothing is listening on this port; `net.connect` fails asynchronously.
    const free = await freePort()
    transport = new TcpTransport({ port: free, logTag: 'stub-tcp' })

    const event = await new Promise<TransportCloseEvent>((resolve) => {
      transport!.onClose(resolve)
    })
    expect(event.failedToStart).toBe(true)
  })

  it('close() hangs up our socket but leaves the peer process alive', async () => {
    const started = await startTcpStub()
    stub = started.proc
    transport = new TcpTransport({ port: started.port, logTag: 'stub-tcp' })
    await roundTripInitialize(transport)

    let exited = false
    started.proc.on('exit', () => {
      exited = true
    })

    transport.close()
    await new Promise((r) => setTimeout(r, 200))

    // We do not own the peer, so closing the socket must not take it down.
    expect(exited).toBe(false)
    expect(started.proc.killed).toBe(false)
  })
})

describe('StdioTransport', () => {
  it('round-trips a framed message against the stub over pipes', async () => {
    transport = new StdioTransport({
      command: process.execPath,
      args: [FIXTURE],
      cwd: process.cwd(),
      logTag: 'stub'
    })

    const response = await roundTripInitialize(transport)
    expect(response.id).toBe(1)
    expect((response.result as { capabilities: unknown }).capabilities).toBeTruthy()
  })

  it('reports a spawn failure as a failed-to-start close', async () => {
    transport = new StdioTransport({
      command: path.join(__dirname, 'no-such-binary-anywhere'),
      args: [],
      cwd: process.cwd(),
      logTag: 'missing'
    })

    const event = await new Promise<TransportCloseEvent>((resolve) => {
      transport!.onClose(resolve)
    })
    expect(event.failedToStart).toBe(true)
    expect(event.reason).toBeTruthy()
  })

  it('force-kills a server that ignores the polite stop', async () => {
    transport = new StdioTransport({
      command: process.execPath,
      args: [
        '-e',
        "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log(process.pid)"
      ],
      cwd: process.cwd(),
      logTag: 'stubborn',
      forceKillMs: 50
    })
    const pid = Number(await new Promise<Buffer>((resolve) => transport!.onData(resolve)))

    transport.close()
    try {
      await vi.waitFor(() => expect(() => process.kill(pid, 0)).toThrow(), 3000)
    } finally {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // already gone, as expected
      }
    }
  })
})

/** A momentarily-free port: bind to 0, read the assignment, release it. */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port
      srv.close(() => resolve(port))
    })
  })
}
