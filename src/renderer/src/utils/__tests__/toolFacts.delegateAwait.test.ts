import { describe, it, expect } from 'vitest'
import { toolFacts } from '../toolFacts'
import { parseToolResult } from '../toolResultBlocks'

describe('delegate_await tool facts and result blocks', () => {
  it('yields done/model/duration/cost badges in that order for a successful await', () => {
    const toolUse: Parameters<typeof toolFacts>[0] = {
      type: 'tool-use',
      callId: 'call_1',
      toolName: 'kleron_delegate_await',
      toolInput: {},
      summary: 'Awaiting delegate'
    }
    const result: Parameters<typeof toolFacts>[1] = {
      type: 'tool-result',
      callId: 'call_1',
      content: JSON.stringify({
        success: true,
        result: 'Subagent finished work',
        model: 'claude-3-7-sonnet',
        durationMs: 4200,
        costUsd: 0.035
      })
    }
    const facts = toolFacts(toolUse, result)
    expect(facts).toEqual([
      { kind: 'badge', label: 'done', color: 'success', icon: 'i-lucide-check' },
      { kind: 'badge', label: 'claude-3-7-sonnet' },
      { kind: 'badge', label: '4s' },
      { kind: 'badge', label: '$0.04' }
    ])
  })

  it('yields a failed badge for a failed await', () => {
    const toolUse: Parameters<typeof toolFacts>[0] = {
      type: 'tool-use',
      callId: 'call_2',
      toolName: 'kleron_delegate_await',
      toolInput: {},
      summary: 'Awaiting delegate'
    }
    const result: Parameters<typeof toolFacts>[1] = {
      type: 'tool-result',
      callId: 'call_2',
      content: JSON.stringify({
        success: false,
        error: 'Child process exited abnormally'
      })
    }
    const facts = toolFacts(toolUse, result)
    expect(facts).toEqual([{ kind: 'badge', label: 'failed', color: 'error', icon: 'i-lucide-x' }])
  })

  it('yields no delegate facts for non-JSON content', () => {
    const toolUse: Parameters<typeof toolFacts>[0] = {
      type: 'tool-use',
      callId: 'call_3',
      toolName: 'kleron_delegate_await',
      toolInput: {},
      summary: 'Awaiting delegate'
    }
    const result: Parameters<typeof toolFacts>[1] = {
      type: 'tool-result',
      callId: 'call_3',
      content: 'plain non-JSON error or text'
    }
    expect(() => {
      const facts = toolFacts(toolUse, result)
      expect(facts.some((f) => f.label === 'done')).toBe(false)
    }).not.toThrow()
  })

  it('parses successful await result as a single text block with the result string', () => {
    const blocks = parseToolResult(
      JSON.stringify({
        success: true,
        result: 'Subagent completed the work successfully.'
      }),
      { toolName: 'kleron_delegate_await' }
    )
    expect(blocks).toEqual([{ kind: 'text', text: 'Subagent completed the work successfully.' }])
  })

  it('parses failed await result as a single error text block', () => {
    const blocks = parseToolResult(
      JSON.stringify({
        success: false,
        error: 'Execution failed: timed out'
      }),
      { toolName: 'kleron_delegate_await' }
    )
    expect(blocks).toEqual([{ kind: 'text', text: 'Execution failed: timed out', error: true }])
  })

  it('matches the namespaced tool name too', () => {
    const blocks = parseToolResult(JSON.stringify({ success: true, result: 'ok' }), {
      toolName: 'mcp__kleron__kleron_delegate_await'
    })
    expect(blocks).toEqual([{ kind: 'text', text: 'ok' }])
  })

  it('leaves no body for an empty or missing reply and no JSON tree', () => {
    const ctx = { toolName: 'kleron_delegate_await' }
    expect(parseToolResult(JSON.stringify({ success: true, result: '' }), ctx)).toEqual([])
    expect(
      parseToolResult(JSON.stringify({ success: true, model: 'm', durationMs: 5 }), ctx)
    ).toEqual([])
    expect(parseToolResult(JSON.stringify({ success: false }), ctx)).toEqual([])
  })

  it('omits the cost badge for a free run and formats the boundaries', () => {
    const toolUse: Parameters<typeof toolFacts>[0] = {
      type: 'tool-use',
      callId: 'call_4',
      toolName: 'kleron_delegate_await',
      toolInput: {},
      summary: 'Awaiting delegate'
    }
    const facts = (content: Record<string, unknown>): string[] =>
      toolFacts(toolUse, {
        type: 'tool-result',
        callId: 'call_4',
        content: JSON.stringify(content)
      }).map((f) => f.label)
    expect(facts({ success: true, costUsd: 0, durationMs: 999 })).toEqual(['done', '999ms'])
    expect(facts({ success: true, costUsd: 0.01, durationMs: 1000 })).toEqual([
      'done',
      '1s',
      '$0.01'
    ])
    expect(facts({ success: true, costUsd: 0.005 })).toEqual(['done', '$0.0050'])
  })
})
