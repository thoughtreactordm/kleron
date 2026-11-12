import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref, type Ref } from 'vue'
import {
  groupRoundParts,
  roundSummary,
  useMessageSegments,
  type Segment
} from '../useMessageSegments'
import { useSettingsStore } from '@renderer/stores/settings'
import type { ChatDensityMode } from '@shared/settings/schema'
import type { ChatMessage, ChatMessagePart } from '../../types'

vi.mock('@renderer/utils/markdown', () => ({
  renderMarkdown: vi.fn((text: string) => `<p>${text}</p>`)
}))

const p = (part: Record<string, unknown>): ChatMessagePart => part as unknown as ChatMessagePart

function msgRef(parts: ChatMessagePart[]): Ref<ChatMessage> {
  return ref<ChatMessage>({
    id: 'm1',
    role: 'agent',
    content: '',
    timestamp: '2026-01-01T00:00:00Z',
    parts,
    streaming: false
  } as ChatMessage)
}

function setDensity(mode: ChatDensityMode): void {
  ;(window as unknown as { api: Record<string, unknown> }).api.settingsSet = async () => {}
  void useSettingsStore().set('chat.densityMode', mode)
}

const fullTurn = (): ChatMessagePart[] => [
  p({ type: 'text', text: 'intro' }),
  p({ type: 'thinking', text: 'let me look' }),
  p({ type: 'tool-use', toolName: 'Read', callId: 'a', summary: 'Read a.ts' }),
  p({ type: 'tool-result', callId: 'a', content: 'ok' }),
  p({ type: 'text', text: 'outro' })
]

function roundOf(segments: Segment[]): Extract<Segment, { kind: 'round' }> {
  const round = segments.find((s) => s.kind === 'round')
  if (!round || round.kind !== 'round') throw new Error('expected a round segment')
  return round
}

describe('useMessageSegments — thinking is shown only in Verbose', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it.each<ChatDensityMode>(['default', 'spacious', 'compact'])(
    'drops thinking from the round in %s',
    (mode) => {
      setDensity(mode)
      const { segments } = useMessageSegments(msgRef(fullTurn()))
      expect(segments.value.map((s) => s.kind)).toEqual(['text', 'round', 'text'])
      const round = roundOf(segments.value)
      expect(round.parts.map((x) => x.type)).toEqual(['tool-use', 'tool-result'])
    }
  )

  it('keeps thinking in Verbose', () => {
    setDensity('verbose')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundOf(segments.value).parts.map((x) => x.type)).toEqual([
      'thinking',
      'tool-use',
      'tool-result'
    ])
  })

  it('leaves Quiet building tool parts (the template hides them) without thinking', () => {
    setDensity('quiet')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundOf(segments.value).parts.map((x) => x.type)).toEqual(['tool-use', 'tool-result'])
  })

  it.each<ChatDensityMode>(['default', 'spacious', 'compact'])(
    'yields no round at all for a thinking-only round in %s',
    (mode) => {
      setDensity(mode)
      const { segments } = useMessageSegments(
        msgRef([
          p({ type: 'text', text: 'a' }),
          p({ type: 'thinking', text: 'one' }),
          p({ type: 'thinking', text: 'two' }),
          p({ type: 'text', text: 'b' })
        ])
      )
      expect(segments.value.map((s) => s.kind)).toEqual(['text', 'text'])
    }
  )

  it('keeps a thinking-only round in Verbose', () => {
    setDensity('verbose')
    const { segments } = useMessageSegments(
      msgRef([p({ type: 'text', text: 'a' }), p({ type: 'thinking', text: 'one' })])
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['text', 'round'])
  })

  it('attaches no thinking to tool cards outside Verbose, and does inside it', () => {
    setDensity('default')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    const card = groupRoundParts(roundOf(segments.value).parts)[0]
    expect(card.kind === 'tool-card' && card.thinking).toEqual([])
    setDensity('verbose')
    const verboseCard = groupRoundParts(roundOf(segments.value).parts)[0]
    expect(verboseCard.kind === 'tool-card' && verboseCard.thinking).toHaveLength(1)
  })

  it('does not mention Reasoning in the summary of a non-verbose round', () => {
    setDensity('compact')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundSummary(roundOf(segments.value).parts)).toBe('1 tool call')
    setDensity('verbose')
    expect(roundSummary(roundOf(segments.value).parts)).toBe('Reasoning · 1 tool call')
  })

  const readThinkRead = (): ChatMessagePart[] => [
    p({ type: 'tool-use', toolName: 'Read', callId: 'a', summary: 'Read a' }),
    p({ type: 'thinking', text: 'hm' }),
    p({ type: 'tool-use', toolName: 'Read', callId: 'b', summary: 'Read b' })
  ]

  it('merges same-name tool calls into one chip across a hidden thought', () => {
    setDensity('default')
    const { segments } = useMessageSegments(msgRef(readThinkRead()))
    const parts = roundOf(segments.value).parts
    expect(parts).toHaveLength(1)
    expect(parts[0].type === 'tool-use' && parts[0].count).toBe(2)
  })

  it('keeps those tool calls apart in Verbose, where the thought separates them', () => {
    setDensity('verbose')
    const { segments } = useMessageSegments(msgRef(readThinkRead()))
    expect(roundOf(segments.value).parts.map((x) => x.type)).toEqual([
      'tool-use',
      'thinking',
      'tool-use'
    ])
  })

  it('yields no segments for a thinking-only message outside Verbose, one round in Verbose', () => {
    setDensity('default')
    const { segments } = useMessageSegments(msgRef([p({ type: 'thinking', text: 'hm' })]))
    expect(segments.value).toEqual([])
    setDensity('verbose')
    expect(segments.value.map((s) => s.kind)).toEqual(['round'])
  })

  it('follows the setting reactively for an already-built message', async () => {
    setDensity('default')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundOf(segments.value).parts.some((x) => x.type === 'thinking')).toBe(false)

    setDensity('verbose')
    await nextTick()
    expect(roundOf(segments.value).parts.some((x) => x.type === 'thinking')).toBe(true)

    setDensity('default')
    await nextTick()
    expect(roundOf(segments.value).parts.some((x) => x.type === 'thinking')).toBe(false)
  })

  it('does not touch the stored parts', () => {
    setDensity('default')
    const msg = msgRef(fullTurn())
    expect(useMessageSegments(msg).segments.value.length).toBeGreaterThan(0)
    expect(msg.value.parts?.some((x) => x.type === 'thinking')).toBe(true)
  })

  it('keeps settled segments identical across a recompute', () => {
    setDensity('default')
    const msg = msgRef(fullTurn())
    const { segments } = useMessageSegments(msg)
    const before = [...segments.value]
    msg.value.parts = [...(msg.value.parts ?? []), p({ type: 'thinking', text: 'more' })]
    const after = segments.value
    expect(after).toHaveLength(before.length)
    after.forEach((seg, i) => expect(seg).toBe(before[i]))
  })
})
