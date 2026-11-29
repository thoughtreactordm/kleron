// =============================================================================
// JSON-RPC over stdio — the base protocol framing
// =============================================================================
// Language servers speak JSON-RPC 2.0 framed the way LSP's base protocol
// specifies: `Content-Length: <bytes>\r\n\r\n<body>`, back to back on one pipe.
// Nothing about that is server-specific, so it lives here, on its own, with no
// child process and no Electron in sight — which is also what makes it the one
// part of the manager that unit-tests in a plain node environment
// (see [[vitest-no-electron-stub]]).
//
// The awkward parts this module exists to absorb:
//
//   - **`Content-Length` counts bytes, not characters.** A body with a non-ASCII
//     identifier in it is longer in bytes than in JS characters, so the stream
//     is sliced as a `Buffer` and decoded only once a whole body has arrived.
//     Decoding first and counting characters truncates mid-message.
//   - **Chunks are not messages.** One `data` event can carry half a header,
//     three whole messages, or a body split across four reads.
//   - **A malformed message must not wedge the pipe.** A header without a
//     length, or a body that is not JSON, is dropped and the stream resyncs at
//     the next header instead of stalling forever waiting for bytes that will
//     never make sense.
// =============================================================================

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

/** Frame `message` for the wire: LSP base-protocol header plus a JSON body. */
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
 * Incremental decoder: feed it raw stdout chunks, get back whole messages.
 *
 * Stateful and single-owner — one instance per child process, discarded with
 * it. `append` returns every message that completed in this chunk, in order,
 * and keeps whatever tail is left for the next one.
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

// ---------------------------------------------------------------------------
// Message classification
// ---------------------------------------------------------------------------
//
// JSON-RPC distinguishes its three message kinds by which fields are present,
// not by a tag, and getting that wrong is how a server request ends up
// resolving a client promise. Spelled out once here so the manager reads as
// intent rather than field probing.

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

// ---------------------------------------------------------------------------
// Restart backoff
// ---------------------------------------------------------------------------

/** Ceiling on the restart delay, so a server that recovers is not punished. */
const MAX_RESTART_DELAY_MS = 30_000
const BASE_RESTART_DELAY_MS = 500

/**
 * Delay before restart attempt `attempt` (1-based), doubling from 500ms and
 * capped at 30s.
 *
 * A server that dies on startup — a missing toolchain, an unparseable config —
 * will do it every time, and a fixed retry would respawn it in a tight loop for
 * as long as the file stays open.
 */
export function restartDelay(attempt: number): number {
  const exponent = Math.max(0, Math.floor(attempt) - 1)
  return Math.min(BASE_RESTART_DELAY_MS * 2 ** exponent, MAX_RESTART_DELAY_MS)
}
