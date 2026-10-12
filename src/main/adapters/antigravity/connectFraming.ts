/**
 * Connect protocol streaming envelopes, as the Antigravity language server
 * speaks them over `application/connect+json` (confirmed live, PROTOCOL.md
 * WS21-24 row E1): each message is a 1-byte flag, a big-endian uint32 byte
 * length, then the JSON payload. Flag bit 0x02 marks the end-of-stream
 * message, whose payload is `{error?, metadata?}`. Flag bit 0x01 would mean
 * a compressed payload; the server never sends it and this decoder treats it
 * as a frame it cannot read.
 *
 * Pure byte handling, kept apart from `AntigravityServerManager` so it can be
 * unit-tested without a socket.
 */

export const CONNECT_FLAG_COMPRESSED = 0x01
export const CONNECT_FLAG_END_STREAM = 0x02

export interface ConnectFrame {
  flag: number
  /** Raw UTF-8 payload; `JSON.parse` it yourself so a bad frame is reported with context. */
  payload: string
}

/** Wrap one JSON value in a Connect envelope with the given flag (default: a data frame). */
export function encodeConnectEnvelope(value: unknown, flag = 0): Buffer {
  const json = Buffer.from(JSON.stringify(value))
  const envelope = Buffer.alloc(5 + json.length)
  envelope.writeUInt8(flag, 0)
  envelope.writeUInt32BE(json.length, 1)
  json.copy(envelope, 5)
  return envelope
}

/**
 * Incremental decoder: feed it socket chunks in order and take complete
 * frames out as they become available. A frame split across chunks is held
 * until its last byte arrives.
 */
export class ConnectFrameDecoder {
  private buffer: Buffer = Buffer.alloc(0)

  /** Append a chunk and return every frame completed by it, in order. */
  push(chunk: Buffer): ConnectFrame[] {
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk])
    const frames: ConnectFrame[] = []
    while (this.buffer.length >= 5) {
      const flag = this.buffer.readUInt8(0)
      const length = this.buffer.readUInt32BE(1)
      if (this.buffer.length < 5 + length) break
      frames.push({ flag, payload: this.buffer.subarray(5, 5 + length).toString('utf8') })
      this.buffer = this.buffer.subarray(5 + length)
    }
    return frames
  }

  /** Bytes held back waiting for the rest of a frame. Non-zero at stream end means a truncated frame. */
  get pendingBytes(): number {
    return this.buffer.length
  }
}

export function isEndOfStream(frame: ConnectFrame): boolean {
  return (frame.flag & CONNECT_FLAG_END_STREAM) !== 0
}
