import { describe, expect, it } from 'vitest'
import { groupRoundParts, type RoundInnerPart } from '../useMessageSegments'

describe('groupRoundParts', () => {
  it('pairs tool-use with matching callId result and preceding thinking', () => {
    const parts: RoundInnerPart[] = [
      { type: 'thinking', text: 'hmm' },
      { type: 'tool-use', toolName: 'Read', summary: 'Read a.ts', callId: '1', count: 1 },
      { type: 'tool-result', callId: '1', content: 'ok' },
      { type: 'tool-use', toolName: 'Bash', summary: 'ls', callId: '2', count: 1 },
      { type: 'tool-result', callId: '2', content: 'files', isError: false }
    ]
    const groups = groupRoundParts(parts)
    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({
      kind: 'tool-card',
      toolUse: { callId: '1' },
      result: { content: 'ok' },
      thinking: [{ text: 'hmm' }]
    })
    expect(groups[1]).toMatchObject({
      kind: 'tool-card',
      toolUse: { callId: '2' },
      thinking: []
    })
  })

  it('leaves orphan thinking and unmatched results as standalone groups', () => {
    const parts: RoundInnerPart[] = [
      { type: 'thinking', text: 'alone' },
      { type: 'tool-result', content: 'stray', callId: 'x' }
    ]
    expect(groupRoundParts(parts)).toEqual([
      { kind: 'thinking', part: parts[0] },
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
})
