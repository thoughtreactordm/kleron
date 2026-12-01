import { describe, expect, it, vi } from 'vitest'
import {
  TOOL_RESULT_MAX_CHARS,
  type StreamEvent,
  type TransportMode
} from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

function run(frames: object[], transportMode: TransportMode = 'stream-session'): StreamEvent[] {
  const events: StreamEvent[] = []
  const parser = new AgentParser(
    'stream:conv1',
    'Claude',
    (e: StreamEvent) => events.push(e),
    () => {},
    () => {},
    transportMode
  )
  parser.feed(frames.map((f) => JSON.stringify(f)).join('\n') + '\n')
  return events
}

// ---------------------------------------------------------------------------
// Claude never emits a top-level `tool_result` frame. Per the real capture in
// docs/logs/claude-subagent-stream-capture-2026-09-17.ndjson, every result
// arrives wrapped in a top-level `user` message with `parent_tool_use_id:
// null` for the agent's own calls. That case used to return [] outright, so
// no Claude tool call ever produced an `agent:tool-result`.
// ---------------------------------------------------------------------------

/** Shape copied from the capture (line 13), content abridged. */
function parentToolResult(overrides: Record<string, unknown> = {}): object {
  return {
    type: 'user',
    message: {
      role: 'user',
      content: [
        {
          tool_use_id: 'toolu_01TPXgBiA7BGLDJoGGe6YNRt',
          type: 'tool_result',
          content: [{ type: 'text', text: 'Applied 1 edit to src/foo.ts' }]
        }
      ]
    },
    parent_tool_use_id: null,
    ...overrides
  }
}

describe('Claude parent-level tool_result', () => {
  it('emits agent:tool-result for the agent’s own tool call', () => {
    const results = run([parentToolResult()]).filter((e) => e.type === 'agent:tool-result')

    expect(results).toHaveLength(1)
    expect(results[0].callId).toBe('toolu_01TPXgBiA7BGLDJoGGe6YNRt')
    expect(results[0].content).toBe('Applied 1 edit to src/foo.ts')
    expect(results[0].isError).toBe(false)
  })

  it('treats a missing parent_tool_use_id the same as an explicit null', () => {
    const frame = parentToolResult()
    delete (frame as Record<string, unknown>).parent_tool_use_id

    expect(run([frame]).filter((e) => e.type === 'agent:tool-result')).toHaveLength(1)
  })

  it('preserves is_error', () => {
    const frame = {
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          {
            tool_use_id: 'toolu_err',
            type: 'tool_result',
            is_error: true,
            content: [{ type: 'text', text: 'File does not exist.' }]
          }
        ]
      }
    }
    const results = run([frame]).filter((e) => e.type === 'agent:tool-result')

    expect(results).toHaveLength(1)
    expect(results[0].isError).toBe(true)
  })

  it('caps content at TOOL_RESULT_MAX_CHARS and flags the cut', () => {
    const frame = {
      type: 'user',
      parent_tool_use_id: null,
      message: {
        role: 'user',
        content: [
          {
            tool_use_id: 'toolu_big',
            type: 'tool_result',
            content: [{ type: 'text', text: 'x'.repeat(TOOL_RESULT_MAX_CHARS + 1000) }]
          }
        ]
      }
    }
    const results = run([frame]).filter((e) => e.type === 'agent:tool-result')

    expect(results[0].content).toHaveLength(TOOL_RESULT_MAX_CHARS)
    expect(results[0].truncated).toBe(true)
  })

  it('emits nothing for an echoed user prompt carrying no tool_result block', () => {
    // Cursor echoes the user's own message back as a top-level `user` frame.
    const frame = {
      type: 'user',
      parent_tool_use_id: null,
      message: { role: 'user', content: [{ type: 'text', text: 'please fix the build' }] }
    }

    expect(run([frame])).toHaveLength(0)
  })

  it('still routes a subagent tool_result as a step, not as agent:tool-result', () => {
    const frame = parentToolResult({ parent_tool_use_id: 'toolu_parent1' })

    expect(run([frame]).filter((e) => e.type === 'agent:tool-result')).toHaveLength(0)
  })
})
