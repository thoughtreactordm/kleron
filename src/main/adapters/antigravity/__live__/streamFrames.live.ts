// WS21-30 groundwork: capture what StreamAgentStateUpdates frames actually
// carry during a real turn (tool call, thinking, a few sentences of text),
// so the push-update client is built against real shapes. Spends real
// Antigravity quota. Results go to docs/plans/cascade-probe-results/.
import * as https from 'https'
import { describe, expect, it } from 'vitest'
import {
  createProbeStack,
  makeScratchWorkspace,
  runTurn,
  withCascade,
  writeResult,
  PROBE_MODEL
} from './harness'

/** Truncate long strings and blank absolute paths so the capture stays readable and redacted. */
function trim(value: unknown): unknown {
  if (typeof value === 'string') {
    if (/^([a-zA-Z]:[\\/]|file:\/\/\/|\/(Users|home)\/)/.test(value)) return '<path>'
    return value.length > 160 ? `${value.slice(0, 160)}…(${value.length})` : value
  }
  if (Array.isArray(value)) return value.map(trim)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trim(v)]))
  }
  return value
}

describe('stream frame capture (WS21-30)', () => {
  it('E9 frame contents during a turn', async () => {
    const data: Record<string, unknown> = {}
    const scratch = await makeScratchWorkspace('stream-e9')
    try {
      const stack = createProbeStack()
      const ep = await stack.server.ensureRunning()
      await withCascade(stack.client, scratch.dir, PROBE_MODEL, async (cascadeId) => {
        const frames: Array<{ atMs: number; flag: number; body: unknown }> = []
        const start = Date.now()
        const json = Buffer.from(
          JSON.stringify({ conversationId: cascadeId, subscriberId: 'kleron-e9' })
        )
        const env = Buffer.alloc(5 + json.length)
        env.writeUInt8(0, 0)
        env.writeUInt32BE(json.length, 1)
        json.copy(env, 5)

        let buf = Buffer.alloc(0)
        const req = https.request({
          hostname: '127.0.0.1',
          port: ep.httpsPort,
          path: '/exa.language_server_pb.LanguageServerService/StreamAgentStateUpdates',
          method: 'POST',
          rejectUnauthorized: false,
          headers: {
            'Content-Type': 'application/connect+json',
            'Connect-Protocol-Version': '1',
            'x-codeium-csrf-token': ep.csrf,
            'Content-Length': env.length
          }
        })
        const ended = new Promise<void>((resolve) => {
          req.on('response', (res) => {
            data.status = res.statusCode
            res.on('data', (chunk: Buffer) => {
              buf = Buffer.concat([buf, chunk])
              while (buf.length >= 5) {
                const flag = buf.readUInt8(0)
                const len = buf.readUInt32BE(1)
                if (buf.length < 5 + len) break
                const payload = buf.subarray(5, 5 + len).toString('utf8')
                buf = buf.subarray(5 + len)
                let body: unknown = payload
                try {
                  body = trim(JSON.parse(payload))
                } catch {
                  /* keep the raw text */
                }
                if (frames.length < 80) frames.push({ atMs: Date.now() - start, flag, body })
              }
            })
            res.on('end', () => resolve())
            res.on('error', () => resolve())
          })
          req.on('error', (err) => {
            data.requestError = err.message
            resolve()
          })
        })
        req.end(env)

        await new Promise((r) => setTimeout(r, 1500))
        const turnStart = Date.now() - start
        const events = await runTurn(stack.protocol, {
          cascadeId,
          modelKeyOrEnum: PROBE_MODEL,
          userMessage:
            'List the files in this folder with your directory tool, then write three short sentences about what you found.',
          interactionMode: 'auto-allow'
        })
        data.turn = {
          startedAtMs: turnStart,
          endedAtMs: Date.now() - start,
          events: events.map((e) => e.event.type)
        }
        await new Promise((r) => setTimeout(r, 3000))
        req.destroy()
        await ended
        data.frames = frames
      })
    } catch (err) {
      data.error = err instanceof Error ? err.message : String(err)
    } finally {
      await scratch.cleanup().catch(() => undefined)
    }
    expect(await writeResult('stream-frames', 'E9', data)).toBeTruthy()
  }, 180_000)
})
