// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  CONNECT_FLAG_END_STREAM,
  ConnectFrameDecoder,
  encodeConnectEnvelope,
  isEndOfStream
} from '../connectFraming'

describe('encodeConnectEnvelope', () => {
  it('writes the flag, a big-endian length and the JSON payload', () => {
    const env = encodeConnectEnvelope({ conversationId: 'c1' })
    const json = Buffer.from(JSON.stringify({ conversationId: 'c1' }))
    expect(env.readUInt8(0)).toBe(0)
    expect(env.readUInt32BE(1)).toBe(json.length)
    expect(env.subarray(5).toString('utf8')).toBe(json.toString('utf8'))
  })

  it('sets the end-of-stream flag when asked', () => {
    expect(encodeConnectEnvelope({}, CONNECT_FLAG_END_STREAM).readUInt8(0)).toBe(2)
  })
})

describe('ConnectFrameDecoder', () => {
  it('yields every complete frame in a chunk, in order', () => {
    const decoder = new ConnectFrameDecoder()
    const chunk = Buffer.concat([
      encodeConnectEnvelope({ update: { status: 'RUNNING' } }),
      encodeConnectEnvelope({ update: { fullyIdle: true } }),
      encodeConnectEnvelope({}, CONNECT_FLAG_END_STREAM)
    ])
    const frames = decoder.push(chunk)
    expect(frames.map((f) => f.flag)).toEqual([0, 0, 2])
    expect(JSON.parse(frames[0].payload)).toEqual({ update: { status: 'RUNNING' } })
    expect(isEndOfStream(frames[2])).toBe(true)
    expect(decoder.pendingBytes).toBe(0)
  })

  it('holds a frame split across chunks until its last byte arrives', () => {
    const decoder = new ConnectFrameDecoder()
    const env = encodeConnectEnvelope({ update: { trajectoryId: 't-1234567890' } })
    // Split inside the header, then inside the payload.
    expect(decoder.push(env.subarray(0, 3))).toEqual([])
    expect(decoder.pendingBytes).toBe(3)
    expect(decoder.push(env.subarray(3, 12))).toEqual([])
    const frames = decoder.push(env.subarray(12))
    expect(frames).toHaveLength(1)
    expect(JSON.parse(frames[0].payload)).toEqual({ update: { trajectoryId: 't-1234567890' } })
    expect(decoder.pendingBytes).toBe(0)
  })

  it('reports bytes left over from a truncated frame', () => {
    const decoder = new ConnectFrameDecoder()
    const env = encodeConnectEnvelope({ a: 1 })
    expect(decoder.push(env.subarray(0, env.length - 1))).toEqual([])
    expect(decoder.pendingBytes).toBe(env.length - 1)
  })
})
