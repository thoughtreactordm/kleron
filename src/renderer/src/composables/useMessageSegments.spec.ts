import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { ref, type Ref } from 'vue'
import { useSettingsStore } from '@renderer/stores/settings'
import { useMessageSegments, roundSummary, type RoundInnerPart } from './useMessageSegments'
import type { ChatMessage, ChatMessagePart } from '../types'

function msgRef(parts: ChatMessagePart[], extra: Partial<ChatMessage> = {}): Ref<ChatMessage> {
  return ref<ChatMessage>({
    id: 'm1',
    role: 'agent',
    content: '',
    timestamp: '2026-01-01T00:00:00Z',
    parts,
    ...extra
  } as ChatMessage)
}

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('useMessageSegments — segment grouping', () => {
  it('returns [] when there are no parts', () => {
    const { segments } = useMessageSegments(msgRef([]))
    expect(segments.value).toEqual([])
  })

  it('passes text and choice parts through as their own segments', () => {
    const parts = [
      { type: 'text', text: 'hello' },
      { type: 'multiple-choice', choices: [{ key: 'a', text: 'A' }] }
    ] as unknown as ChatMessagePart[]
    const { segments } = useMessageSegments(msgRef(parts))
    expect(segments.value.map((s) => s.kind)).toEqual(['text', 'choice'])
  })

  it('collapses consecutive thinking/tool parts into a single round (Verbose)', () => {
    ;(window as unknown as { api: Record<string, unknown> }).api.settingsSet = async () => {}
    void useSettingsStore().set('chat.densityMode', 'verbose')
    const parts = [
      { type: 'thinking', text: 'hmm' },
      { type: 'tool-use', toolName: 'Read', callId: '1' },
      { type: 'tool-result', callId: '1' },
      { type: 'text', text: 'done' }
    ] as unknown as ChatMessagePart[]
    const { segments } = useMessageSegments(msgRef(parts))
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'text'])
    const round = segments.value[0]
    if (round.kind !== 'round') throw new Error('expected round')
    expect(round.parts).toHaveLength(3)
  })

  it('condenses back-to-back identical tool-use calls with a count', () => {
    const parts = [
      { type: 'tool-use', toolName: 'Read', callId: '1', summary: 'a.ts' },
      { type: 'tool-use', toolName: 'Read', callId: '2', summary: 'b.ts' },
      { type: 'tool-use', toolName: 'Read', callId: '3', summary: 'c.ts' }
    ] as unknown as ChatMessagePart[]
    const { segments } = useMessageSegments(msgRef(parts))
    const round = segments.value[0]
    if (round.kind !== 'round') throw new Error('expected round')
    expect(round.parts).toHaveLength(1)
    expect(round.parts[0].count).toBe(3)
    // keeps the latest summary
    expect((round.parts[0] as { summary?: string }).summary).toBe('c.ts')
  })

  it('starts a new round when a different tool follows', () => {
    const parts = [
      { type: 'tool-use', toolName: 'Read', callId: '1' },
      { type: 'tool-use', toolName: 'Write', callId: '2' }
    ] as unknown as ChatMessagePart[]
    const { segments } = useMessageSegments(msgRef(parts))
    const round = segments.value[0]
    if (round.kind !== 'round') throw new Error('expected round')
    expect(round.parts).toHaveLength(2)
  })

  it('correlates kleron_delegate_await across a text boundary and drops the await round parts', () => {
    const parts = [
      {
        type: 'tool-use',
        toolName: 'kleron_delegate',
        callId: 's1',
        toolInput: { prompt: 'Check status' }
      },
      {
        type: 'tool-result',
        callId: 's1',
        content: JSON.stringify({ jobId: 'j1', status: 'started' })
      },
      { type: 'text', text: 'Waiting…' },
      {
        type: 'tool-use',
        toolName: 'kleron_delegate_await',
        callId: 'a1',
        toolInput: { jobId: 'j1' }
      },
      {
        type: 'tool-result',
        callId: 'a1',
        content: JSON.stringify({
          success: true,
          result: 'hi',
          model: 'm',
          durationMs: 1200
        })
      }
    ] as unknown as ChatMessagePart[]
    const { segments } = useMessageSegments(msgRef(parts))
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'text'])
    const round = segments.value[0]
    if (round.kind !== 'round') throw new Error('expected round')
    expect(round.parts).toHaveLength(2)
    expect(round.awaitResults?.get('j1')).toEqual({
      success: true,
      result: 'hi',
      model: 'm',
      durationMs: 1200
    })
  })

  it('leaves kleron_delegate_await in place when it precedes the spawn', () => {
    const parts = [
      {
        type: 'tool-use',
        toolName: 'kleron_delegate_await',
        callId: 'a1',
        toolInput: { jobId: 'j1' }
      },
      {
        type: 'tool-result',
        callId: 'a1',
        content: JSON.stringify({ success: true, result: 'early' })
      },
      { type: 'text', text: 'Now spawning…' },
      {
        type: 'tool-use',
        toolName: 'kleron_delegate',
        callId: 's1',
        toolInput: { prompt: 'Check status' }
      },
      {
        type: 'tool-result',
        callId: 's1',
        content: JSON.stringify({ jobId: 'j1', status: 'started' })
      }
    ] as unknown as ChatMessagePart[]
    const { segments } = useMessageSegments(msgRef(parts))
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'text', 'round'])
    const firstRound = segments.value[0]
    if (firstRound.kind !== 'round') throw new Error('expected round')
    expect(firstRound.parts).toHaveLength(2)
    expect(firstRound.awaitResults).toBeUndefined()
  })

  it('matches kleron_delegate_await via jobIds array across rounds', () => {
    const parts = [
      {
        type: 'tool-use',
        toolName: 'kleron_delegate',
        callId: 's1',
        toolInput: { prompt: 'Batch check' }
      },
      {
        type: 'tool-result',
        callId: 's1',
        content: JSON.stringify({ jobId: 'j1', status: 'started' })
      },
      { type: 'text', text: 'Waiting…' },
      {
        type: 'tool-use',
        toolName: 'kleron_delegate_await',
        callId: 'a1',
        toolInput: { jobIds: ['j1'] }
      },
      {
        type: 'tool-result',
        callId: 'a1',
        content: JSON.stringify({ success: true, result: 'batch-ok' })
      }
    ] as unknown as ChatMessagePart[]
    const { segments } = useMessageSegments(msgRef(parts))
    expect(segments.value.map((s) => s.kind)).toEqual(['round', 'text'])
    const round = segments.value[0]
    if (round.kind !== 'round') throw new Error('expected round')
    expect(round.awaitResults?.get('j1')).toEqual({
      success: true,
      result: 'batch-ok'
    })
  })
})

describe('useMessageSegments — isRoundCollapsed', () => {
  it('stays expanded while streaming', () => {
    const parts = [
      { type: 'tool-use', toolName: 'Read', callId: '1' },
      { type: 'text', text: 'hi' }
    ] as unknown as ChatMessagePart[]
    const { isRoundCollapsed } = useMessageSegments(msgRef(parts, { streaming: true }))
    expect(isRoundCollapsed.value).toBe(false)
  })

  it('collapses once finished streaming with at least one text segment', () => {
    const parts = [
      { type: 'tool-use', toolName: 'Read', callId: '1' },
      { type: 'text', text: 'hi' }
    ] as unknown as ChatMessagePart[]
    const { isRoundCollapsed } = useMessageSegments(msgRef(parts, { streaming: false }))
    expect(isRoundCollapsed.value).toBe(true)
  })

  it('stays expanded when there is no text segment', () => {
    const parts = [
      { type: 'tool-use', toolName: 'Read', callId: '1' }
    ] as unknown as ChatMessagePart[]
    const { isRoundCollapsed } = useMessageSegments(msgRef(parts, { streaming: false }))
    expect(isRoundCollapsed.value).toBe(false)
  })
})

describe('useMessageSegments — rotationTick', () => {
  it('counts distinct tool-name transitions, not repeats', () => {
    const parts = [
      { type: 'tool-use', toolName: 'Read', callId: '1' },
      { type: 'tool-use', toolName: 'Read', callId: '2' },
      { type: 'tool-use', toolName: 'Write', callId: '3' },
      { type: 'tool-use', toolName: 'Read', callId: '4' }
    ] as unknown as ChatMessagePart[]
    const { rotationTick } = useMessageSegments(msgRef(parts))
    expect(rotationTick.value).toBe(3)
  })
})

describe('roundSummary', () => {
  it('summarizes reasoning and tool counts', () => {
    const parts = [
      { type: 'thinking' },
      { type: 'tool-use', toolName: 'Read', count: 2 }
    ] as unknown as RoundInnerPart[]
    expect(roundSummary(parts)).toBe('Reasoning · 2 tool calls')
  })

  it('singularizes a single tool call', () => {
    const parts = [{ type: 'tool-use', toolName: 'Read', count: 1 }] as unknown as RoundInnerPart[]
    expect(roundSummary(parts)).toBe('1 tool call')
  })

  it('falls back to Details when empty', () => {
    expect(roundSummary([])).toBe('Details')
  })
})
