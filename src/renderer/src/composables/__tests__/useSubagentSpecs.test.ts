import { describe, expect, it } from 'vitest'
import {
  subagentSpecsFromToolUse,
  isDelegateToolName,
  delegateJobIdFromToolResult
} from '../useSubagentSpecs'

describe('subagentSpecsFromToolUse', () => {
  it('returns [] for a non-spawning tool', () => {
    expect(subagentSpecsFromToolUse('Read', { file_path: '/a.ts' })).toEqual([])
    expect(subagentSpecsFromToolUse('Bash', { command: 'ls' })).toEqual([])
  })

  it('returns [] with no toolName or empty input', () => {
    expect(subagentSpecsFromToolUse(undefined, { prompt: 'x' })).toEqual([])
    expect(subagentSpecsFromToolUse('Agent', undefined)).toEqual([])
    expect(subagentSpecsFromToolUse('Agent', {})).toEqual([])
  })

  it('parses Claude native Agent/Task input', () => {
    const input = {
      description: 'Explore the repo',
      prompt: 'Find all usages of X',
      subagent_type: 'general-purpose'
    }
    expect(subagentSpecsFromToolUse('Agent', input)).toEqual([
      {
        source: 'claude-native',
        prompt: 'Find all usages of X',
        role: 'general-purpose',
        model: undefined,
        label: 'Explore the repo'
      }
    ])
    // 'Task' is also accepted (some CLI builds name the native subagent tool this).
    expect(subagentSpecsFromToolUse('Task', input)).toHaveLength(1)
  })

  it('parses kleron_delegate input, namespaced or not', () => {
    const input = { prompt: 'Summarize file.ts', model: 'ollama:qwen3:8b', files: ['file.ts'] }
    expect(subagentSpecsFromToolUse('kleron_delegate', input)).toEqual([
      {
        source: 'kleron-delegate',
        prompt: 'Summarize file.ts',
        model: 'ollama:qwen3:8b',
        label: 'Summarize file.ts'
      }
    ])
    expect(subagentSpecsFromToolUse('mcp__kleron__kleron_delegate', input)).toEqual([
      {
        source: 'kleron-delegate',
        prompt: 'Summarize file.ts',
        model: 'ollama:qwen3:8b',
        label: 'Summarize file.ts'
      }
    ])
  })

  it('derives a cleaned single-line label from a kleron_delegate prompt', () => {
    const input = {
      prompt: '## Inspect the subagent card header chrome and verify badge order\nSecond paragraph'
    }
    expect(subagentSpecsFromToolUse('kleron_delegate', input)).toEqual([
      {
        source: 'kleron-delegate',
        prompt:
          '## Inspect the subagent card header chrome and verify badge order\nSecond paragraph',
        model: undefined,
        label: 'Inspect the subagent card header chrome and verify badge…'
      }
    ])
  })

  it('does not treat kleron_delegate_await / _status / _cancel as a spawn', () => {
    expect(subagentSpecsFromToolUse('kleron_delegate_await', { jobId: 'dlg-1' })).toEqual([])
    expect(subagentSpecsFromToolUse('mcp__kleron__kleron_delegate_status', {})).toEqual([])
    expect(subagentSpecsFromToolUse('mcp__kleron__kleron_delegate_cancel', {})).toEqual([])
  })

  it('parses Antigravity invoke_subagent with Subagents as a JSON string', () => {
    const input = { Subagents: '[{"Model":"inherit","Prompt":"Review the diff"}]' }
    expect(subagentSpecsFromToolUse('invoke_subagent', input)).toEqual([
      {
        source: 'antigravity-native',
        prompt: 'Review the diff',
        role: undefined,
        model: 'inherit',
        label: undefined
      }
    ])
  })

  it('parses Antigravity invoke_subagent with Subagents as a real array, multiple children', () => {
    const input = {
      Subagents: [
        { Prompt: 'Write tests', Role: 'writer', Model: 'inherit' },
        { prompt: 'Review tests', role: 'reviewer' }
      ]
    }
    expect(subagentSpecsFromToolUse('invoke_subagent', input)).toEqual([
      {
        source: 'antigravity-native',
        prompt: 'Write tests',
        role: 'writer',
        model: 'inherit',
        label: undefined
      },
      {
        source: 'antigravity-native',
        prompt: 'Review tests',
        role: 'reviewer',
        model: undefined,
        label: undefined
      }
    ])
  })

  it('handles lowercase casing and TypeName/InitialPrompt fallbacks defensively', () => {
    const input = { subagents: [{ initialPrompt: 'Do X', typeName: 'planner' }] }
    expect(subagentSpecsFromToolUse('invoke_subagent', input)).toEqual([
      {
        source: 'antigravity-native',
        prompt: 'Do X',
        role: 'planner',
        model: undefined,
        label: undefined
      }
    ])
  })

  it('returns [] for invoke_subagent with unparseable or non-array Subagents', () => {
    expect(subagentSpecsFromToolUse('invoke_subagent', { Subagents: 'not json' })).toEqual([])
    expect(subagentSpecsFromToolUse('invoke_subagent', { Subagents: { not: 'an array' } })).toEqual(
      []
    )
    expect(subagentSpecsFromToolUse('invoke_subagent', {})).toEqual([])
  })
})

describe('isDelegateToolName', () => {
  it('matches kleron_delegate exactly or namespaced', () => {
    expect(isDelegateToolName('kleron_delegate')).toBe(true)
    expect(isDelegateToolName('mcp__kleron__kleron_delegate')).toBe(true)
  })

  it('rejects the await/status/cancel siblings and unrelated tools', () => {
    expect(isDelegateToolName('kleron_delegate_await')).toBe(false)
    expect(isDelegateToolName('kleron_delegate_status')).toBe(false)
    expect(isDelegateToolName('kleron_delegate_cancel')).toBe(false)
    expect(isDelegateToolName('Read')).toBe(false)
    expect(isDelegateToolName(undefined)).toBe(false)
  })
})

describe('delegateJobIdFromToolResult', () => {
  it('extracts jobId from the started result JSON', () => {
    const content = JSON.stringify({ jobId: 'dlg-42', model: 'ollama:m', status: 'started' })
    expect(delegateJobIdFromToolResult(content)).toBe('dlg-42')
  })

  it('returns undefined for missing, malformed, or jobId-less content', () => {
    expect(delegateJobIdFromToolResult(undefined)).toBeUndefined()
    expect(delegateJobIdFromToolResult('not json')).toBeUndefined()
    expect(delegateJobIdFromToolResult(JSON.stringify({ status: 'started' }))).toBeUndefined()
  })
})
