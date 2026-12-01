import { describe, expect, it, vi } from 'vitest'
import type { StreamEvent, TransportMode } from '../../../shared/streamEvents'

vi.mock('../windowBroadcast', () => ({ broadcast: () => {}, onBroadcast: () => () => {} }))

const { ClaudeStreamParser: AgentParser } = await import('../ClaudeStreamParser')

function run(
  frames: object[],
  transportMode: TransportMode = 'stream-session'
): { events: StreamEvent[] } {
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
  return { events }
}

const init = { type: 'system', subtype: 'init', model: 'claude-opus-5-5', session_id: 's1' }
const BAD_MODEL_TEXT =
  "There's an issue with the selected model (nope). It may not exist or you may not have access to it."

const ofType = (events: StreamEvent[], type: string): StreamEvent[] =>
  events.filter((e) => e.type === type)

describe('Claude failed turns (stream-session)', () => {
  it('reports a bad-model failure once as a warning, not as Claude speaking', () => {
    const { events } = run([
      init,
      {
        // An earlier real reply gives the parser usage to report, with its model.
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          id: 'msg_1',
          model: 'claude-opus-5-5',
          role: 'assistant',
          content: [{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }],
          usage: { input_tokens: 10, output_tokens: 1 }
        }
      },
      {
        type: 'assistant',
        error: 'model_not_found',
        parent_tool_use_id: null,
        message: {
          model: '<synthetic>',
          role: 'assistant',
          content: [{ type: 'text', text: BAD_MODEL_TEXT }]
        }
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: true,
        api_error_status: 404,
        terminal_reason: 'api_error',
        result: BAD_MODEL_TEXT,
        total_cost_usd: 0
      }
    ])

    const warnings = ofType(events, 'agent:warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0].message).toBe(BAD_MODEL_TEXT)
    expect(ofType(events, 'agent:error')).toHaveLength(0)
    expect(ofType(events, 'agent:reasoning')).toHaveLength(0)
    expect(ofType(events, 'turn:end')).toHaveLength(1)
    expect(events.indexOf(warnings[0])).toBeLessThan(events.indexOf(ofType(events, 'turn:end')[0]))
    const usage = ofType(events, 'agent:usage')
    expect(usage.length).toBeGreaterThan(0)
    expect(usage.at(-1)?.model).toBe('claude-opus-5-5')
  })

  it('reports error_max_turns with the first errors[] entry', () => {
    const { events } = run([
      init,
      {
        type: 'result',
        subtype: 'error_max_turns',
        is_error: true,
        terminal_reason: 'max_turns',
        errors: ['Reached maximum number of turns (1)'],
        total_cost_usd: 0.0028
      }
    ])

    const warnings = ofType(events, 'agent:warning')
    expect(warnings).toHaveLength(1)
    expect(warnings[0].message).toBe('Reached maximum number of turns (1)')
    expect(ofType(events, 'agent:error')).toHaveLength(0)
    expect(ofType(events, 'turn:end')).toHaveLength(1)
  })

  it('stays quiet for a user interrupt', () => {
    const { events } = run([
      init,
      {
        type: 'result',
        subtype: 'error_during_execution',
        is_error: true,
        terminal_reason: 'aborted_streaming',
        errors: ['[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null'],
        total_cost_usd: 0
      }
    ])

    expect(ofType(events, 'agent:warning')).toHaveLength(0)
    expect(ofType(events, 'agent:error')).toHaveLength(0)
    expect(ofType(events, 'turn:end')).toHaveLength(1)
  })

  it('still renders synthetic slash-command output as reasoning', () => {
    const { events } = run([
      init,
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          model: '<synthetic>',
          role: 'assistant',
          content: [{ type: 'text', text: 'Context Usage: 12k / 200k tokens' }]
        }
      }
    ])

    const reasoning = ofType(events, 'agent:reasoning')
    expect(reasoning).toHaveLength(1)
    expect(reasoning[0].content).toBe('Context Usage: 12k / 200k tokens')
    expect(ofType(events, 'agent:warning')).toHaveLength(0)
  })

  it('emits no warning for a successful turn', () => {
    const { events } = run([
      init,
      {
        type: 'assistant',
        parent_tool_use_id: null,
        message: {
          model: 'claude-opus-5-5',
          role: 'assistant',
          content: [{ type: 'text', text: 'Done.' }]
        }
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        terminal_reason: 'completed',
        result: 'Done.',
        total_cost_usd: 0.01
      }
    ])

    expect(ofType(events, 'agent:warning')).toHaveLength(0)
    expect(ofType(events, 'agent:error')).toHaveLength(0)
    expect(ofType(events, 'agent:reasoning')).toHaveLength(1)
    expect(ofType(events, 'turn:end')).toHaveLength(1)
  })
})

const apiErrorLine = {
  type: 'assistant',
  error: 'model_not_found',
  parent_tool_use_id: null,
  message: {
    model: '<synthetic>',
    role: 'assistant',
    content: [{ type: 'text', text: BAD_MODEL_TEXT }]
  }
}
const failedResult = {
  type: 'result',
  subtype: 'success',
  is_error: true,
  terminal_reason: 'api_error',
  result: BAD_MODEL_TEXT,
  total_cost_usd: 0
}

describe('Claude failed turns (other transports and stale state)', () => {
  it('warns once and still completes in one-shot transport', () => {
    const { events } = run([init, apiErrorLine, failedResult], 'one-shot')

    expect(ofType(events, 'agent:warning')).toHaveLength(1)
    expect(ofType(events, 'agent:reasoning')).toHaveLength(0)
    expect(ofType(events, 'agent:complete')).toHaveLength(1)
  })

  it('leaves a subtype "error" result to the existing agent:error branch', () => {
    const { events } = run([
      init,
      { type: 'result', subtype: 'error', is_error: true, error: 'boom', total_cost_usd: 0 }
    ])

    expect(ofType(events, 'agent:error')).toHaveLength(1)
    expect(ofType(events, 'agent:warning')).toHaveLength(0)
  })

  it('does not carry an API-error line into a later turn that ended without a result', () => {
    const { events } = run([
      init,
      apiErrorLine,
      init,
      { ...failedResult, result: 'Some other failure' }
    ])

    const warnings = ofType(events, 'agent:warning')
    expect(warnings).toHaveLength(2)
    expect(warnings[1].message).toBe('Some other failure')
  })
})
