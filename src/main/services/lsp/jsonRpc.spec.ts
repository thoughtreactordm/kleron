import { describe, expect, it, vi } from 'vitest'
import {
  encodeMessage,
  isNotification,
  isResponse,
  isServerRequest,
  MessageStream,
  restartDelay,
  type JsonRpcMessage
} from './jsonRpc'

/** Feed a stream one chunk and return what completed. */
function decode(stream: MessageStream, text: string | Buffer): JsonRpcMessage[] {
  return stream.append(typeof text === 'string' ? Buffer.from(text, 'utf-8') : text)
}

describe('encodeMessage', () => {
  it('frames a message with a byte-counted Content-Length header', () => {
    const encoded = encodeMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    const text = encoded.toString('utf-8')
    const [header, body] = text.split('\r\n\r\n')

    expect(header).toBe(`Content-Length: ${Buffer.byteLength(body, 'utf-8')}`)
    expect(JSON.parse(body)).toEqual({ jsonrpc: '2.0', id: 1, method: 'initialize' })
  })

  it('counts bytes rather than characters for non-ASCII bodies', () => {
    // "→" is one JS character but three UTF-8 bytes; a character count here is
    // what truncates the body on the far side.
    const encoded = encodeMessage({ method: 'log', params: { message: '→→→' } })
    const separator = encoded.indexOf('\r\n\r\n')
    const declared = Number(
      /Content-Length: (\d+)/.exec(encoded.subarray(0, separator).toString())![1]
    )

    expect(declared).toBe(encoded.length - separator - 4)
    expect(declared).toBeGreaterThan(
      JSON.stringify({ method: 'log', params: { message: '→→→' } }).length
    )
  })
})

describe('MessageStream', () => {
  it('round-trips an encoded message', () => {
    const stream = new MessageStream()
    const message = { jsonrpc: '2.0' as const, id: 7, result: { capabilities: {} } }

    expect(decode(stream, encodeMessage(message))).toEqual([message])
    expect(stream.pendingBytes).toBe(0)
  })

  it('decodes several messages arriving in one chunk', () => {
    const stream = new MessageStream()
    const chunk = Buffer.concat([
      encodeMessage({ id: 1, method: 'a' }),
      encodeMessage({ id: 2, method: 'b' }),
      encodeMessage({ method: 'c' })
    ])

    expect(decode(stream, chunk).map((m) => m.method)).toEqual(['a', 'b', 'c'])
  })

  it('waits for a body split across chunks', () => {
    const stream = new MessageStream()
    const encoded = encodeMessage({ id: 1, result: 'hello world' })
    const split = encoded.length - 5

    expect(decode(stream, encoded.subarray(0, split))).toEqual([])
    expect(stream.pendingBytes).toBe(split)
    expect(decode(stream, encoded.subarray(split))).toEqual([{ id: 1, result: 'hello world' }])
  })

  it('waits for a header split across chunks', () => {
    const stream = new MessageStream()
    const encoded = encodeMessage({ id: 1, method: 'ping' })

    expect(decode(stream, encoded.subarray(0, 8))).toEqual([])
    expect(decode(stream, encoded.subarray(8))).toEqual([{ id: 1, method: 'ping' }])
  })

  it('keeps the tail of a chunk that ends mid-message', () => {
    const stream = new MessageStream()
    const first = encodeMessage({ id: 1, method: 'first' })
    const second = encodeMessage({ id: 2, method: 'second' })
    const chunk = Buffer.concat([first, second.subarray(0, 10)])

    expect(decode(stream, chunk).map((m) => m.method)).toEqual(['first'])
    expect(decode(stream, second.subarray(10)).map((m) => m.method)).toEqual(['second'])
  })

  it('reports a body that is not JSON and resyncs on the next message', () => {
    const onError = vi.fn()
    const stream = new MessageStream({ onError })
    const garbage = Buffer.from('Content-Length: 5\r\n\r\n{{{{{', 'utf-8')

    expect(decode(stream, garbage)).toEqual([])
    expect(onError).toHaveBeenCalledOnce()
    expect(decode(stream, encodeMessage({ id: 9, method: 'after' }))).toEqual([
      { id: 9, method: 'after' }
    ])
  })

  it('skips a header block with no Content-Length', () => {
    const onError = vi.fn()
    const stream = new MessageStream({ onError })
    const chunk = Buffer.concat([
      Buffer.from('X-Nonsense: 1\r\n\r\n', 'utf-8'),
      encodeMessage({ id: 3, method: 'survivor' })
    ])

    expect(decode(stream, chunk)).toEqual([{ id: 3, method: 'survivor' }])
    expect(onError).toHaveBeenCalledOnce()
  })

  it('tolerates extra headers alongside Content-Length', () => {
    const stream = new MessageStream()
    const body = JSON.stringify({ id: 4, method: 'typed' })
    const chunk =
      `Content-Type: application/vscode-jsonrpc; charset=utf-8\r\n` +
      `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`

    expect(decode(stream, chunk)).toEqual([{ id: 4, method: 'typed' }])
  })

  it('discards a partial frame on reset', () => {
    const stream = new MessageStream()
    const encoded = encodeMessage({ id: 1, method: 'dropped' })

    decode(stream, encoded.subarray(0, encoded.length - 3))
    stream.reset()

    expect(stream.pendingBytes).toBe(0)
    expect(decode(stream, encoded.subarray(encoded.length - 3))).toEqual([])
  })

  it('abandons a frame that would exceed the buffer cap', () => {
    const onError = vi.fn()
    const stream = new MessageStream({ onError, maxBufferBytes: 64 })

    expect(decode(stream, 'Content-Length: 4096\r\n\r\npartial')).toEqual([])
    expect(onError).toHaveBeenCalledOnce()
    expect(stream.pendingBytes).toBe(0)
  })
})

describe('message classification', () => {
  const serverRequest = { id: 1, method: 'workspace/configuration' }
  const response = { id: 1, result: [] }
  const notification = { method: 'textDocument/publishDiagnostics', params: {} }

  it('separates the three JSON-RPC message kinds', () => {
    expect([serverRequest, response, notification].map(isServerRequest)).toEqual([
      true,
      false,
      false
    ])
    expect([serverRequest, response, notification].map(isResponse)).toEqual([false, true, false])
    expect([serverRequest, response, notification].map(isNotification)).toEqual([
      false,
      false,
      true
    ])
  })

  it('treats a null id as "no id" — a notification, not a response', () => {
    expect(isResponse({ id: null, result: 1 })).toBe(false)
    expect(isNotification({ id: null, method: 'exit' })).toBe(true)
  })
})

describe('restartDelay', () => {
  it('doubles from 500ms and caps at 30s', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(restartDelay)).toEqual([
      500, 1000, 2000, 4000, 8000, 16000, 30000
    ])
  })

  it('never returns less than the base delay', () => {
    expect(restartDelay(0)).toBe(500)
    expect(restartDelay(-3)).toBe(500)
  })
})
