import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent, TransportMode } from '../../../shared/streamEvents'

// Electron-free import, as in the other parser tests ([[vitest-no-electron-stub]]).
vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

// ---------------------------------------------------------------------------
// Regression: one large stream event must never silence the rest of the stream.
//
// A Claude Read of a PNG arrives as ONE `user` line carrying the base64 twice
// (the tool_result block and `tool_use_result.file`), so a ~250 KB screenshot
// is a ~1 MB line. The old brace-counting parser capped an object at 512 KB,
// reset mid-object, drove its depth negative on the tail's closing braces, and
// never emitted another event for the life of the process: no tool result, no
// permission request, no text, no `result`. Frame shapes below mirror a real
// `claude --output-format stream-json --verbose` capture (CLI 2.1.283).
// ---------------------------------------------------------------------------

const SESSION = '617d1b33-ea33-4ff4-872a-732856559315'

function newParser(transport: TransportMode = 'stream-session'): {
  parser: InstanceType<typeof AgentParser>
  events: StreamEvent[]
} {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    transport
  )
  return { parser, events }
}

/** Feed like a pipe does: arbitrary 64 KB slices, ignoring line boundaries. */
function feedChunked(parser: InstanceType<typeof AgentParser>, frames: object[]): void {
  const blob = frames.map((f) => JSON.stringify(f)).join('\n') + '\n'
  for (let i = 0; i < blob.length; i += 65536) parser.feed(blob.slice(i, i + 65536))
}

const init = { type: 'system', subtype: 'init', session_id: SESSION, model: 'claude-opus-5-5' }

const readCall = {
  type: 'assistant',
  message: {
    id: 'msg_1',
    role: 'assistant',
    content: [
      { type: 'tool_use', id: 'toolu_img', name: 'Read', input: { file_path: '/tmp/shot.png' } }
    ]
  },
  parent_tool_use_id: null,
  session_id: SESSION
}

/** A Read-an-image result with `b64Chars` of base64, carried twice like the CLI does. */
function imageResult(b64Chars: number): object {
  const data = 'A'.repeat(b64Chars)
  return {
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          tool_use_id: 'toolu_img',
          type: 'tool_result',
          content: [{ type: 'image', source: { type: 'base64', data, media_type: 'image/png' } }]
        }
      ]
    },
    parent_tool_use_id: null,
    session_id: SESSION,
    tool_use_result: {
      type: 'image',
      file: {
        base64: data,
        type: 'image/png',
        originalSize: 249759,
        dimensions: {
          originalWidth: 2560,
          originalHeight: 1640,
          displayWidth: 2000,
          displayHeight: 1281
        }
      }
    }
  }
}

// The CLI's downscale notice: a user-role text message, not a real user turn.
const downscaleNotice = {
  type: 'user',
  message: {
    role: 'user',
    content: [{ type: 'text', text: '[Image: original 2560x1640, displayed at 2000x1281.]' }]
  },
  parent_tool_use_id: null,
  session_id: SESSION,
  isSynthetic: true
}

const permissionRequest = {
  type: 'control_request',
  request_id: 'req-1',
  request: {
    subtype: 'can_use_tool',
    tool_name: 'Bash',
    input: { command: 'node -e \'sharp("a.png").extract({left:0})\'', description: 'Crop' },
    tool_use_id: 'toolu_bash'
  }
}

function text(id: string, t: string): object {
  return {
    type: 'assistant',
    message: { id, role: 'assistant', content: [{ type: 'text', text: t }] },
    parent_tool_use_id: null,
    session_id: SESSION
  }
}

const result = {
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'done',
  session_id: SESSION,
  num_turns: 2
}

describe('AgentParser — large stream events (stream-session pipe)', () => {
  it('keeps parsing after a 5 MB image event: tool result, permission, text, and the next turn', () => {
    const { parser, events } = newParser()
    const big = imageResult(2_600_000) // ~5.2 MB line
    expect(JSON.stringify(big).length).toBeGreaterThan(5_000_000)

    feedChunked(parser, [
      init,
      readCall,
      big,
      downscaleNotice,
      permissionRequest,
      text('msg_2', 'Nothing is stuck'),
      result,
      // The user's next message starts a fresh turn on the same process.
      init,
      text('msg_3', 'Second turn reply'),
      result
    ])

    const types = events.map((e) => e.type)
    expect(types).not.toContain('agent:warning')

    const toolResult = events.find((e) => e.type === 'agent:tool-result')
    expect(toolResult?.callId).toBe('toolu_img')
    // The image is summarized; the base64 never reaches an event.
    expect(toolResult?.content).toBe(
      'Image: 2560×1640 PNG, 244 KB (sent to the model at 2000×1281)'
    )
    expect(events.every((e) => JSON.stringify(e).length < 10_000)).toBe(true)

    const perm = events.find((e) => e.type === 'agent:permission-request')
    expect(perm?.permission?.requestId).toBe('req-1')

    const texts = events.filter((e) => e.type === 'agent:reasoning').map((e) => e.content)
    expect(texts).toEqual(['Nothing is stuck', 'Second turn reply'])

    // Both turns end.
    expect(types.filter((t) => t === 'turn:end')).toHaveLength(2)
    // The synthetic downscale notice doesn't surface as anything chat-visible.
    expect(events.some((e) => String(e.content ?? '').includes('displayed at'))).toBe(false)
  })

  it('is unaffected by where chunk boundaries fall', () => {
    const frames = [init, readCall, imageResult(400_000), text('msg_2', 'after'), result]
    const blob = frames.map((f) => JSON.stringify(f)).join('\n') + '\n'
    for (const size of [1, 7, 4096, 65536, blob.length]) {
      // 1-char chunks over a ~1 MB blob are slow; sample the tail instead.
      const { parser, events } = newParser()
      if (size === 1) {
        const cut = blob.length - 2000
        parser.feed(blob.slice(0, cut))
        for (const ch of blob.slice(cut)) parser.feed(ch)
      } else {
        for (let i = 0; i < blob.length; i += size) parser.feed(blob.slice(i, i + size))
      }
      expect(events.filter((e) => e.type === 'agent:reasoning').map((e) => e.content)).toEqual([
        'after'
      ])
    }
  })

  it('reports an unreadable line in the chat and keeps going', () => {
    const { parser, events } = newParser()
    parser.feed(JSON.stringify(init) + '\n')
    parser.feed('{"type":"user","message":{"content":[{"type":"tool_result"' + '\n')
    feedChunked(parser, [text('msg_2', 'still here'), result])

    const warning = events.find((e) => e.type === 'agent:warning')
    expect(warning?.message).toMatch(/couldn't read one event/)
    expect(events.find((e) => e.type === 'agent:reasoning')?.content).toBe('still here')
    expect(events.some((e) => e.type === 'turn:end')).toBe(true)
  })

  it('emits a final event that arrived without a trailing newline on finalize', () => {
    const { parser, events } = newParser()
    parser.feed(JSON.stringify(init) + '\n' + JSON.stringify(text('msg_2', 'last words')))
    expect(events.some((e) => e.type === 'agent:reasoning')).toBe(false)
    parser.finalize(0)
    expect(events.find((e) => e.type === 'agent:reasoning')?.content).toBe('last words')
  })
})

describe('AgentParser — brace framing (PTY)', () => {
  it('parses a multi-MB object instead of resetting mid-object', () => {
    const { parser, events } = newParser('one-shot')
    feedChunked(parser, [init, readCall, imageResult(1_000_000), text('msg_2', 'after image')])
    expect(events.find((e) => e.type === 'agent:tool-result')?.callId).toBe('toolu_img')
    expect(events.find((e) => e.type === 'agent:reasoning')?.content).toBe('after image')
  })

  it('ignores stray closing braces instead of going negative and desyncing', () => {
    const { parser, events } = newParser('one-shot')
    parser.feed('}}}\n' + JSON.stringify(text('msg_1', 'resynced')) + '\n')
    expect(events.find((e) => e.type === 'agent:reasoning')?.content).toBe('resynced')
  })
})
