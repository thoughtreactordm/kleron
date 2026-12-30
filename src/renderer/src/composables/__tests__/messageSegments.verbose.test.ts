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
import {
  NO_OUTPUT_PLACEHOLDER,
  TOOL_CALLS_ONLY_PLACEHOLDER
} from '@renderer/utils/conversationHistory'
import type { ChatVerbosityMode } from '@shared/settings/schema'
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

function setVerbosity(mode: ChatVerbosityMode): void {
  ;(window as unknown as { api: Record<string, unknown> }).api.settingsSet = async () => {}
  void useSettingsStore().set('chat.verbosityMode', mode)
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

describe('useMessageSegments: the thought being written now', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    setVerbosity('verbose')
  })

  it('is the last part of a reply that is still streaming, and no other thought', () => {
    const msg = msgRef([
      p({ type: 'thinking', text: 'first' }),
      p({ type: 'text', text: 'intro' }),
      p({ type: 'thinking', text: 'second' })
    ])
    msg.value.streaming = true
    const { runningThought } = useMessageSegments(msg)
    expect(runningThought.value).toBe(msg.value.parts![2])

    msg.value.parts!.push(p({ type: 'text', text: 'outro' }))
    expect(runningThought.value).toBeNull()
  })

  it('is none once the reply has ended', () => {
    expect(
      useMessageSegments(msgRef([p({ type: 'thinking', text: 'only' })])).runningThought.value
    ).toBeNull()
  })
})

describe('useMessageSegments — thinking is shown only in Verbose', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it.each<ChatVerbosityMode>(['default', 'compact'])(
    'drops thinking from the round in %s',
    (mode) => {
      setVerbosity(mode)
      const { segments } = useMessageSegments(msgRef(fullTurn()))
      expect(segments.value.map((s) => s.kind)).toEqual(['text', 'round', 'text'])
      const round = roundOf(segments.value)
      expect(round.parts.map((x) => x.type)).toEqual(['tool-use', 'tool-result'])
    }
  )

  it('keeps thinking in Verbose', () => {
    setVerbosity('verbose')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundOf(segments.value).parts.map((x) => x.type)).toEqual([
      'thinking',
      'tool-use',
      'tool-result'
    ])
  })

  it('leaves Quiet building tool parts (the template hides them) without thinking', () => {
    setVerbosity('quiet')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundOf(segments.value).parts.map((x) => x.type)).toEqual(['tool-use', 'tool-result'])
  })

  it.each<ChatVerbosityMode>(['default', 'compact'])(
    'yields no round at all for a thinking-only round in %s',
    (mode) => {
      setVerbosity(mode)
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
    setVerbosity('verbose')
    const { segments } = useMessageSegments(
      msgRef([p({ type: 'text', text: 'a' }), p({ type: 'thinking', text: 'one' })])
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['text', 'round'])
  })

  it('gives a thought its row only in Verbose', () => {
    setVerbosity('default')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    const kinds = (): string[] => groupRoundParts(roundOf(segments.value).parts).map((g) => g.kind)
    expect(kinds()).toEqual(['tool-card'])
    setVerbosity('verbose')
    expect(kinds()).toEqual(['thinking', 'tool-card'])
  })

  it('does not mention Reasoning in the summary of a non-verbose round', () => {
    setVerbosity('compact')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundSummary(roundOf(segments.value).parts)).toBe('1 tool call')
    setVerbosity('verbose')
    expect(roundSummary(roundOf(segments.value).parts)).toBe('Reasoning · 1 tool call')
  })

  const readThinkRead = (): ChatMessagePart[] => [
    p({ type: 'tool-use', toolName: 'Read', callId: 'a', summary: 'Read a' }),
    p({ type: 'thinking', text: 'hm' }),
    p({ type: 'tool-use', toolName: 'Read', callId: 'b', summary: 'Read b' })
  ]

  it('merges same-name tool calls into one chip across a hidden thought', () => {
    setVerbosity('default')
    const { segments } = useMessageSegments(msgRef(readThinkRead()))
    const parts = roundOf(segments.value).parts
    expect(parts).toHaveLength(1)
    expect(parts[0].type === 'tool-use' && parts[0].count).toBe(2)
  })

  it('keeps those tool calls apart in Verbose, where the thought separates them', () => {
    setVerbosity('verbose')
    const { segments } = useMessageSegments(msgRef(readThinkRead()))
    expect(roundOf(segments.value).parts.map((x) => x.type)).toEqual([
      'tool-use',
      'thinking',
      'tool-use'
    ])
  })

  it('yields no segments for a thinking-only message outside Verbose, one round in Verbose', () => {
    setVerbosity('default')
    const { segments } = useMessageSegments(msgRef([p({ type: 'thinking', text: 'hm' })]))
    expect(segments.value).toEqual([])
    setVerbosity('verbose')
    expect(segments.value.map((s) => s.kind)).toEqual(['round'])
  })

  it('follows the setting reactively for an already-built message', async () => {
    setVerbosity('default')
    const { segments } = useMessageSegments(msgRef(fullTurn()))
    expect(roundOf(segments.value).parts.some((x) => x.type === 'thinking')).toBe(false)

    setVerbosity('verbose')
    await nextTick()
    expect(roundOf(segments.value).parts.some((x) => x.type === 'thinking')).toBe(true)

    setVerbosity('default')
    await nextTick()
    expect(roundOf(segments.value).parts.some((x) => x.type === 'thinking')).toBe(false)
  })

  it('does not touch the stored parts', () => {
    setVerbosity('default')
    const msg = msgRef(fullTurn())
    expect(useMessageSegments(msg).segments.value.length).toBeGreaterThan(0)
    expect(msg.value.parts?.some((x) => x.type === 'thinking')).toBe(true)
  })

  it('keeps settled segments identical across a recompute', () => {
    setVerbosity('default')
    const msg = msgRef(fullTurn())
    const { segments } = useMessageSegments(msg)
    const before = [...segments.value]
    msg.value.parts = [...(msg.value.parts ?? []), p({ type: 'thinking', text: 'more' })]
    const after = segments.value
    expect(after).toHaveLength(before.length)
    after.forEach((seg, i) => expect(seg).toBe(before[i]))
  })
})

// A turn that only thought keeps `content === ''`, and outside Verbose the thought is hidden, so
// the bubble falls back to the no-output note. AgentMessage renders `fallbackContentHtml` only
// when `showParts` is false, so Verbose shows the thought and never the note.
describe('useMessageSegments — a finished turn that only thought', () => {
  const NOTE_HTML = `<p>${NO_OUTPUT_PLACEHOLDER}</p>`
  const thoughtOnly = (): ChatMessagePart[] => [p({ type: 'thinking', text: 'hm' })]

  function turn(parts: ChatMessagePart[], content: string, streaming: boolean): Ref<ChatMessage> {
    const msg = msgRef(parts)
    msg.value.content = content
    msg.value.streaming = streaming
    return msg
  }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it.each<ChatVerbosityMode>(['default', 'compact', 'quiet'])(
    'shows the no-output note in %s',
    (mode) => {
      setVerbosity(mode)
      const { segments, fallbackContentHtml } = useMessageSegments(turn(thoughtOnly(), '', false))
      expect(segments.value).toEqual([])
      expect(fallbackContentHtml.value).toBe(NOTE_HTML)
    }
  )

  it('shows the thought and not the note in Verbose', () => {
    setVerbosity('verbose')
    const { segments, fallbackContentHtml } = useMessageSegments(turn(thoughtOnly(), '', false))
    expect(segments.value.map((s) => s.kind)).toEqual(['round'])
    expect(fallbackContentHtml.value).toBe('')
  })

  it('shows no note while the turn is still streaming', () => {
    setVerbosity('default')
    const { segments, fallbackContentHtml } = useMessageSegments(turn(thoughtOnly(), '', true))
    expect(segments.value).toEqual([])
    expect(fallbackContentHtml.value).toBe('')
  })

  it('leaves a turn with thinking plus text unchanged', () => {
    setVerbosity('default')
    const parts = [p({ type: 'thinking', text: 'hm' }), p({ type: 'text', text: 'answer' })]
    const { segments, fallbackContentHtml } = useMessageSegments(turn(parts, 'answer', false))
    expect(segments.value.map((s) => s.kind)).toEqual(['text'])
    expect(fallbackContentHtml.value).toBe('<p>answer</p>')
  })

  it('leaves a turn with thinking plus a tool call unchanged', () => {
    setVerbosity('default')
    const parts = [
      p({ type: 'thinking', text: 'hm' }),
      p({ type: 'tool-use', toolName: 'Read', callId: 'a', summary: 'Read a' }),
      p({ type: 'tool-result', callId: 'a', content: 'ok' })
    ]
    const { segments, fallbackContentHtml } = useMessageSegments(
      turn(parts, TOOL_CALLS_ONLY_PLACEHOLDER, false)
    )
    expect(segments.value.map((s) => s.kind)).toEqual(['round'])
    expect(fallbackContentHtml.value).toBe(`<p>${TOOL_CALLS_ONLY_PLACEHOLDER}</p>`)
  })
})

// Quiet hides rounds, so a turn that only called tools has nothing visible in
// its parts. AgentMessage shows the parts when `showParts`, else the fallback,
// which for a finished tool-only turn is its stored tool-calls note.
describe('useMessageSegments — a Quiet turn with only tool calls', () => {
  const NOTE_HTML = `<p>${TOOL_CALLS_ONLY_PLACEHOLDER}</p>`
  const tools = (): ChatMessagePart[] => [
    p({ type: 'tool-use', toolName: 'Read', callId: 'a', summary: 'Read a' }),
    p({ type: 'tool-result', callId: 'a', content: 'ok' })
  ]
  const thinkThenTools = (): ChatMessagePart[] => [p({ type: 'thinking', text: 'hm' }), ...tools()]

  function turn(parts: ChatMessagePart[], content: string, streaming: boolean): Ref<ChatMessage> {
    const msg = msgRef(parts)
    msg.value.content = content
    msg.value.streaming = streaming
    return msg
  }

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the tool-calls note for a finished turn of tool calls only', () => {
    setVerbosity('quiet')
    const { showParts, fallbackContentHtml } = useMessageSegments(
      turn(tools(), TOOL_CALLS_ONLY_PLACEHOLDER, false)
    )
    expect(showParts.value).toBe(false)
    expect(fallbackContentHtml.value).toBe(NOTE_HTML)
  })

  it('shows the tool-calls note for a finished turn of thinking plus tool calls', () => {
    setVerbosity('quiet')
    const { showParts, fallbackContentHtml } = useMessageSegments(
      turn(thinkThenTools(), TOOL_CALLS_ONLY_PLACEHOLDER, false)
    )
    expect(showParts.value).toBe(false)
    expect(fallbackContentHtml.value).toBe(NOTE_HTML)
  })

  it('shows no note while the turn is still streaming', () => {
    setVerbosity('quiet')
    const { showParts, fallbackContentHtml } = useMessageSegments(turn(tools(), '', true))
    expect(showParts.value).toBe(false)
    expect(fallbackContentHtml.value).toBe('')
  })

  it.each([false, true])(
    'shows only the text of a text plus tool calls turn (streaming %s)',
    (streaming) => {
      setVerbosity('quiet')
      const parts = [...thinkThenTools(), p({ type: 'text', text: 'answer' })]
      const { segments, showParts } = useMessageSegments(turn(parts, 'answer', streaming))
      expect(showParts.value).toBe(true)
      expect(segments.value.map((s) => s.kind)).toEqual(['round', 'text'])
    }
  )

  it.each<ChatVerbosityMode>(['default', 'compact', 'verbose'])(
    'keeps the round, not the note, in %s',
    (mode) => {
      setVerbosity(mode)
      const { segments, showParts } = useMessageSegments(
        turn(tools(), TOOL_CALLS_ONLY_PLACEHOLDER, false)
      )
      expect(segments.value.map((s) => s.kind)).toEqual(['round'])
      expect(showParts.value).toBe(true)
    }
  )
})
