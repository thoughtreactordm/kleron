// JSON-RPC 2.0 framing for LSP's base protocol (`Content-Length: <bytes>` header, then the body).
// `Content-Length` counts bytes, so a body is decoded only once complete; decoding first truncates
// mid-message. A malformed frame is dropped and the stream resyncs at the next header instead of
// stalling.

export type JsonRpcId = number | string

export interface JsonRpcMessage {
  jsonrpc?: '2.0'
  /** Present on requests and responses, absent on notifications. */
  id?: JsonRpcId | null
  /** Present on requests and notifications, absent on responses. */
  method?: string
  params?: unknown
  result?: unknown
  error?: { code?: number; message?: string; data?: unknown }
}

const HEADER_SEPARATOR = '\r\n\r\n'
const CONTENT_LENGTH = /^Content-Length:[ \t]*(\d+)[ \t]*$/im

export function encodeMessage(message: JsonRpcMessage): Buffer {
  const body = Buffer.from(JSON.stringify(message), 'utf-8')
  const header = Buffer.from(`Content-Length: ${body.length}${HEADER_SEPARATOR}`, 'ascii')
  return Buffer.concat([header, body])
}

export interface MessageStreamOptions {
  /**
   * Called for a frame that could not be decoded. The stream has already
   * resynced by the time this runs — it is diagnostics, not a chance to
   * recover.
   */
  onError?: (error: Error, body: string) => void
  /**
   * Refuse to buffer more than this many bytes while waiting for a complete
   * frame. A server writing garbage would otherwise grow the buffer without
   * bound. Default 32 MiB, which is far past any real LSP payload.
   */
  maxBufferBytes?: number
}

/**
 * Incremental decoder: feed it raw stdout chunks and get back whole messages. Stateful and
 * single-owner: one instance per child process, discarded with it. `append` returns the messages
 * completed in each chunk and keeps the tail.
 */
export class MessageStream {
  private buffer: Buffer = Buffer.alloc(0)
  private readonly onError?: (error: Error, body: string) => void
  private readonly maxBufferBytes: number

  constructor(options: MessageStreamOptions = {}) {
    this.onError = options.onError
    this.maxBufferBytes = options.maxBufferBytes ?? 32 * 1024 * 1024
  }

  /** Bytes currently held waiting for a complete frame. Test/diagnostic aid. */
  get pendingBytes(): number {
    return this.buffer.length
  }

  /** Drop any partial frame — used when the process behind the stream dies. */
  reset(): void {
    this.buffer = Buffer.alloc(0)
  }

  append(chunk: Buffer): JsonRpcMessage[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])

    const messages: JsonRpcMessage[] = []

    while (this.buffer.length > 0) {
      const headerEnd = this.buffer.indexOf(HEADER_SEPARATOR)
      if (headerEnd === -1) {
        // No complete header yet. Only guard the size here: a partial *body* is
        // already bounded by the Content-Length we agreed to wait for.
        if (this.buffer.length > this.maxBufferBytes) {
          this.onError?.(
            new Error(`No message header in ${this.buffer.length} bytes; discarding`),
            ''
          )
          this.reset()
        }
        break
      }

      const header = this.buffer.subarray(0, headerEnd).toString('ascii')
      const match = CONTENT_LENGTH.exec(header)
      if (!match) {
        // Unusable header — skip past it and look for the next one rather than
        // waiting on a length that was never announced.
        this.buffer = this.buffer.subarray(headerEnd + HEADER_SEPARATOR.length)
        this.onError?.(new Error('Message header has no Content-Length'), header)
        continue
      }

      const length = Number(match[1])
      const bodyStart = headerEnd + HEADER_SEPARATOR.length
      const bodyEnd = bodyStart + length
      if (this.buffer.length < bodyEnd) {
        if (length > this.maxBufferBytes) {
          this.onError?.(new Error(`Message of ${length} bytes exceeds the buffer cap`), header)
          this.reset()
        }
        break
      }

      const body = this.buffer.subarray(bodyStart, bodyEnd).toString('utf-8')
      this.buffer = this.buffer.subarray(bodyEnd)

      try {
        messages.push(JSON.parse(body) as JsonRpcMessage)
      } catch (err) {
        // surfaced: handed to the onError callback with the offending body
        this.onError?.(err instanceof Error ? err : new Error(String(err)), body)
      }
    }

    return messages
  }
}

// JSON-RPC tells its three message kinds apart by which fields are present, not by a tag. Getting
// that wrong lets a server request resolve a client promise.

/** A call *from* the server that expects a response (`id` and `method`). */
export function isServerRequest(
  message: JsonRpcMessage
): message is JsonRpcMessage & { id: JsonRpcId; method: string } {
  return typeof message.method === 'string' && message.id !== undefined && message.id !== null
}

/** A reply to a request we sent (`id`, no `method`). */
export function isResponse(message: JsonRpcMessage): message is JsonRpcMessage & { id: JsonRpcId } {
  return message.method === undefined && message.id !== undefined && message.id !== null
}

/** A one-way message from the server (`method`, no `id`) — diagnostics, logs. */
export function isNotification(
  message: JsonRpcMessage
): message is JsonRpcMessage & { method: string } {
  return typeof message.method === 'string' && (message.id === undefined || message.id === null)
}

/** Ceiling on the restart delay, so a server that recovers is not punished. */
const MAX_RESTART_DELAY_MS = 30_000
const BASE_RESTART_DELAY_MS = 500

/**
 * Delay before restart attempt `attempt` (1-based): doubles from 500ms, capped at 30s. A server
 * that dies on startup, such as a missing toolchain or an unparseable config, would otherwise
 * respawn in a tight loop for as long as the file stays open.
 */
export function restartDelay(attempt: number): number {
  const exponent = Math.max(0, Math.floor(attempt) - 1)
  return Math.min(BASE_RESTART_DELAY_MS * 2 ** exponent, MAX_RESTART_DELAY_MS)
}
