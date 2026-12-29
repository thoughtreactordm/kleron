import { describe, expect, it } from 'vitest'
import { groupRoundParts, type RoundInnerPart } from '../useMessageSegments'

describe('groupRoundParts', () => {
  it('pairs a tool-use with its result by callId, and gives a thought its own row', () => {
    const parts: RoundInnerPart[] = [
      { type: 'thinking', text: 'hmm' },
      { type: 'tool-use', toolName: 'Read', summary: 'Read a.ts', callId: '1', count: 1 },
      { type: 'tool-result', callId: '1', content: 'ok' },
      { type: 'tool-use', toolName: 'Bash', summary: 'ls', callId: '2', count: 1 },
      { type: 'tool-result', callId: '2', content: 'files', isError: false }
    ]
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(3)
    expect(groups[0]).toEqual({ kind: 'thinking', parts: [parts[0]] })
    expect(groups[1]).toMatchObject({
      kind: 'tool-card',
      toolUse: { callId: '1' },
      result: { content: 'ok' }
    })
    expect(groups[2]).toMatchObject({ kind: 'tool-card', toolUse: { callId: '2' } })
  })

  it('puts thoughts that follow each other in one row, and others where they happened', () => {
    const thought = (text: string): RoundInnerPart => ({ type: 'thinking', text })
    const read: RoundInnerPart = {
      type: 'tool-use',
      toolName: 'Read',
      summary: 'Read',
      callId: '1'
    }
    const parts = [
      thought('a'),
      thought('b'),
      read,
      thought('while it ran'),
      { type: 'tool-result', callId: '1', content: 'ok' } as RoundInnerPart,
      thought('last')
    ]
    expect(
      groupRoundParts(parts).map((g) =>
        g.kind === 'thinking' ? g.parts.map((p) => p.text).join('+') : g.kind
      )
    ).toEqual(['a+b', 'tool-card', 'while it ran+last'])
  })

  it('leaves orphan thinking and unmatched results as standalone groups', () => {
    const parts: RoundInnerPart[] = [
      { type: 'thinking', text: 'alone' },
      { type: 'tool-result', content: 'stray', callId: 'x' }
    ]
    expect(groupRoundParts(parts)).toEqual([
      { kind: 'thinking', parts: [parts[0]] },
      { kind: 'tool-result', part: parts[1] }
    ])
  })

  it('pairs next orphan result when callId is missing', () => {
    const parts: RoundInnerPart[] = [
      { type: 'tool-use', toolName: 'Read', summary: 'Read', count: 1 },
      { type: 'tool-result', content: 'body' }
    ]
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(1)
    expect(groups[0].kind).toBe('tool-card')
    if (groups[0].kind === 'tool-card') {
      expect(groups[0].result?.content).toBe('body')
    }
  })

  it('folds a matching kleron_delegate_await into its earlier spawn group', () => {
    const parts: RoundInnerPart[] = [
      {
        type: 'tool-use',
        toolName: 'kleron_delegate',
        summary: 'Delegate: Reply with probe-A',
        callId: 'spawn-1',
        toolInput: { prompt: 'Reply with probe-A', model: 'ollama:qwen3:8b' }
      },
      {
        type: 'tool-result',
        callId: 'spawn-1',
        content: JSON.stringify({ jobId: 'dlg-1', model: 'ollama:qwen3:8b', status: 'started' })
      },
      {
        type: 'tool-use',
        toolName: 'kleron_delegate_await',
        summary: 'Delegate await',
        callId: 'await-1',
        toolInput: { jobId: 'dlg-1' }
      },
      {
        type: 'tool-result',
        callId: 'await-1',
        content: JSON.stringify({
          success: true,
          result: 'probe-A',
          model: 'ollama:qwen3:8b',
          durationMs: 420,
          costUsd: 0.0012
        })
      }
    ]
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      kind: 'tool-card',
      toolUse: { callId: 'spawn-1' },
      awaitResult: {
        success: true,
        result: 'probe-A',
        model: 'ollama:qwen3:8b',
        durationMs: 420,
        costUsd: 0.0012
      }
    })
  })

  it('keeps an unmatched kleron_delegate_await as its own tool-card group', () => {
    const parts: RoundInnerPart[] = [
      {
        type: 'tool-use',
        toolName: 'kleron_delegate_await',
        summary: 'Delegate await',
        callId: 'await-stray',
        toolInput: { jobId: 'dlg-missing' }
      },
      {
        type: 'tool-result',
        callId: 'await-stray',
        content: JSON.stringify({ success: true, result: 'orphan' })
      }
    ]
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      kind: 'tool-card',
      toolUse: { callId: 'await-stray', toolName: 'kleron_delegate_await' }
    })
  })

  it('attaches success: false and error when a matched kleron_delegate_await failed', () => {
    const parts: RoundInnerPart[] = [
      {
        type: 'tool-use',
        toolName: 'mcp__kleron__kleron_delegate',
        summary: 'Delegate',
        callId: 'spawn-err',
        toolInput: { prompt: 'Run check' }
      },
      {
        type: 'tool-result',
        callId: 'spawn-err',
        content: JSON.stringify({ jobId: 'dlg-err', status: 'started' })
      },
      {
        type: 'tool-use',
        toolName: 'mcp__kleron__kleron_delegate_await',
        summary: 'Delegate await',
        callId: 'await-err',
        toolInput: { jobId: 'dlg-err' }
      },
      {
        type: 'tool-result',
        callId: 'await-err',
        isError: true,
        content: JSON.stringify({
          success: false,
          error: 'Delegate timed out',
          durationMs: 30000
        })
      }
    ]
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      kind: 'tool-card',
      toolUse: { callId: 'spawn-err' },
      awaitResult: {
        success: false,
        error: 'Delegate timed out',
        durationMs: 30000
      }
    })
  })

  it('attaches awaitResult from the message-level awaitResults map onto a spawn group', () => {
    const parts: RoundInnerPart[] = [
      {
        type: 'tool-use',
        toolName: 'kleron_delegate',
        summary: 'Delegate',
        callId: 'spawn-map',
        toolInput: { prompt: 'Run cross-round check' }
      },
      {
        type: 'tool-result',
        callId: 'spawn-map',
        content: JSON.stringify({ jobId: 'dlg-map', status: 'started' })
      }
    ]
    const map = new Map([
      [
        'dlg-map',
        {
          success: true,
          result: 'from-map',
          model: 'ollama:qwen3:8b',
          durationMs: 900
        }
      ]
    ])
    const groups = groupRoundParts(parts, map)
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({
      kind: 'tool-card',
      toolUse: { callId: 'spawn-map' },
      awaitResult: {
        success: true,
        result: 'from-map',
        model: 'ollama:qwen3:8b',
        durationMs: 900
      }
    })
  })

  describe('delegate await that ended before the job', () => {
    it('folds away a running await and leaves spawn card without awaitResult', () => {
      const parts: RoundInnerPart[] = [
        {
          type: 'tool-use',
          toolName: 'kleron_delegate',
          summary: 'Delegate',
          callId: 'spawn-k3f9-1',
          toolInput: { prompt: 'Run task', model: 'ollama:m' }
        },
        {
          type: 'tool-result',
          callId: 'spawn-k3f9-1',
          content: JSON.stringify({ jobId: 'dlg-k3f9-1', model: 'ollama:m', status: 'started' })
        },
        {
          type: 'tool-use',
          toolName: 'kleron_delegate_await',
          summary: 'Delegate await',
          callId: 'await-running',
          toolInput: { jobId: 'dlg-k3f9-1' }
        },
        {
          type: 'tool-result',
          callId: 'await-running',
          content: JSON.stringify({
            jobId: 'dlg-k3f9-1',
            status: 'running',
            model: 'ollama:m',
            elapsedMs: 120000,
            note: 'Still running'
          })
        }
      ]
      const groups = groupRoundParts(parts)
      expect(groups).toHaveLength(1)
      expect(groups[0].kind).toBe('tool-card')
      if (groups[0].kind === 'tool-card') {
        expect(groups[0].toolUse.callId).toBe('spawn-k3f9-1')
        expect(groups[0].awaitResult).toBeUndefined()
      }
    })

    it('folds away intermediate running await and attaches final completed result', () => {
      const parts: RoundInnerPart[] = [
        {
          type: 'tool-use',
          toolName: 'kleron_delegate',
          summary: 'Delegate',
          callId: 'spawn-k3f9-1',
          toolInput: { prompt: 'Run task', model: 'ollama:m' }
        },
        {
          type: 'tool-result',
          callId: 'spawn-k3f9-1',
          content: JSON.stringify({ jobId: 'dlg-k3f9-1', model: 'ollama:m', status: 'started' })
        },
        {
          type: 'tool-use',
          toolName: 'kleron_delegate_await',
          summary: 'Delegate await',
          callId: 'await-running',
          toolInput: { jobId: 'dlg-k3f9-1' }
        },
        {
          type: 'tool-result',
          callId: 'await-running',
          content: JSON.stringify({
            jobId: 'dlg-k3f9-1',
            status: 'running',
            model: 'ollama:m',
            elapsedMs: 120000,
            note: 'Still running'
          })
        },
        {
          type: 'tool-use',
          toolName: 'kleron_delegate_await',
          summary: 'Delegate await',
          callId: 'await-done',
          toolInput: { jobId: 'dlg-k3f9-1' }
        },
        {
          type: 'tool-result',
          callId: 'await-done',
          content: JSON.stringify({
            jobId: 'dlg-k3f9-1',
            success: true,
            result: 'the answer',
            model: 'ollama:m',
            durationMs: 5
          })
        }
      ]
      const groups = groupRoundParts(parts)
      expect(groups).toHaveLength(1)
      expect(groups[0]).toMatchObject({
        kind: 'tool-card',
        toolUse: { callId: 'spawn-k3f9-1' },
        awaitResult: {
          success: true,
          result: 'the answer'
        }
      })
    })

    it('folds away a queued await and leaves spawn card without awaitResult', () => {
      const parts: RoundInnerPart[] = [
        {
          type: 'tool-use',
          toolName: 'kleron_delegate',
          summary: 'Delegate',
          callId: 'spawn-queued',
          toolInput: { prompt: 'Run task', model: 'ollama:m' }
        },
        {
          type: 'tool-result',
          callId: 'spawn-queued',
          content: JSON.stringify({ jobId: 'dlg-k3f9-1', model: 'ollama:m', status: 'started' })
        },
        {
          type: 'tool-use',
          toolName: 'kleron_delegate_await',
          summary: 'Delegate await',
          callId: 'await-queued',
          toolInput: { jobId: 'dlg-k3f9-1' }
        },
        {
          type: 'tool-result',
          callId: 'await-queued',
          content: JSON.stringify({
            jobId: 'dlg-k3f9-1',
            status: 'queued',
            model: 'ollama:m'
          })
        }
      ]
      const groups = groupRoundParts(parts)
      expect(groups).toHaveLength(1)
      expect(groups[0].kind).toBe('tool-card')
      if (groups[0].kind === 'tool-card') {
        expect(groups[0].toolUse.callId).toBe('spawn-queued')
        expect(groups[0].awaitResult).toBeUndefined()
      }
    })
  })
})
