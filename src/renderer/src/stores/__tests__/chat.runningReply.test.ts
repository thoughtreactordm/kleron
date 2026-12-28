import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { joinReplay, samePart } from '../chat/shared'
import { destroyStdoutParser, initStdoutParser } from '../../utils/stdoutParser'
import { stopMarkerKind } from '../../utils/conversationHistory'
import type { ChatMessage, ChatMessagePart } from '../../types'
import type { StreamEvent } from '@shared/streamEvents'

// A reply is saved while it runs, so a crash or a reload keeps what it had.

const CONV = 'conv-run'
const TERM = streamTerminal(CONV)
const EVERY = 5_000

const text = (t: string): ChatMessagePart => ({ type: 'text', text: t })
const tool = (callId: string): ChatMessagePart => ({
  type: 'tool-use',
  toolName: 'Bash',
  summary: `Bash: ${callId}`,
  callId
})
const result = (callId: string): ChatMessagePart => ({ type: 'tool-result', callId, content: 'ok' })

describe('saving a running reply', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  const saves = (): Array<{ parts: ChatMessagePart[]; from: number; content: string }> =>
    (h.api.chatSaveUnfinished as Mock).mock.calls.map(([, input, from]) => ({
      parts: input.parts,
      content: input.content,
      from
    }))
  const tick = (ms = EVERY): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
    chat.currentConversationId = CONV
    chat.startAgentMessage(TERM, 'Claude')
  })

  afterEach(() => {
    destroyStdoutParser()
    vi.useRealTimers()
  })

  it('saves only what changed since the last save', async () => {
    chat.appendPart(TERM, tool('a'))
    chat.appendPart(TERM, text('hel'))
    expect(saves()).toHaveLength(0)
    await tick()
    chat.appendPart(TERM, text('lo'))
    chat.appendPart(TERM, tool('b'))
    await tick()

    expect(saves()).toEqual([
      { from: 0, content: '', parts: [tool('a'), text('hel')] },
      { from: 1, content: '', parts: [text('hello'), tool('b')] }
    ])
  })

  it('goes back to an earlier part that changed', async () => {
    chat.appendPart(TERM, tool('a'))
    chat.appendPart(TERM, tool('b'))
    await tick()
    h.emitParserEvent(streamEvent('agent:tool-progress', TERM, { callId: 'a', content: 'half' }))
    chat.appendPart(TERM, text('x'))
    await tick()
    expect(saves()[1].from).toBe(0)
    expect(saves()[1].parts).toHaveLength(3)
  })

  it('writes nothing while nothing changes, or before there is any output', async () => {
    chat.appendPart(TERM, { type: 'thinking', text: 'hmm' })
    await tick()
    expect(saves()).toHaveLength(0)
    chat.appendPart(TERM, text('hi'))
    await tick()
    await tick(EVERY * 5)
    expect(saves()).toHaveLength(1)
  })

  it('saves everything again after a save that failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    ;(h.api.chatSaveUnfinished as Mock).mockRejectedValueOnce(new Error('disk full'))
    chat.appendPart(TERM, tool('a'))
    await tick()
    chat.appendPart(TERM, tool('b'))
    await tick()
    expect(saves()[1]).toMatchObject({ from: 0, parts: [tool('a'), tool('b')] })
  })

  it('stops at the end of the turn, which saves the whole reply', async () => {
    chat.appendPart(TERM, text('hi'))
    await tick()
    chat.appendPart(TERM, tool('a'))
    h.emitParserEvent(streamEvent('turn:end', TERM))
    await tick(EVERY * 3)
    expect(saves()).toHaveLength(1)
    const add = h.api.chatAddMessage as Mock
    expect(add).toHaveBeenCalledTimes(1)
    expect(add.mock.calls[0][1]).toMatchObject({
      id: (h.api.chatSaveUnfinished as Mock).mock.calls[0][1].id,
      content: 'hi'
    })
  })
})

describe('opening a chat with an unfinished reply', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  const row = (parts: ChatMessagePart[], timestamp = '2026-01-01T00:00:00Z'): object => ({
    id: 'a1',
    conversationId: CONV,
    role: 'agent',
    content: '',
    timestamp,
    sortOrder: 1,
    unfinished: true,
    parts
  })
  const load = (...messages: object[]): void => {
    ;(h.api.chatGetConversation as Mock).mockResolvedValue({ id: CONV })
    ;(h.api.chatGetMessages as Mock).mockResolvedValue({ messages, hasMore: false })
  }
  const live = (events: object[], truncated?: true): void => {
    ;(h.api.claudeStreamIsAlive as Mock).mockResolvedValueOnce(true)
    ;(h.api.claudeStreamGetActiveTurn as Mock).mockResolvedValueOnce({
      terminalId: TERM,
      events: events.map((e) => ({ agentId: TERM, message: '', timestamp: 1, ...e })),
      ...(truncated && { truncated })
    })
  }
  const kinds = (): string[] => chat.getMessagesFor(CONV).map((m) => stopMarkerKind(m) ?? m.role)
  const added = (): ChatMessage[] => (h.api.chatAddMessage as Mock).mock.calls.map((c) => c[1])

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
    return () => destroyStdoutParser()
  })

  it('finishes it as far as it got and says Kleron closed', async () => {
    load(row([text('half an answer'), tool('a')]))
    await chat.hydrateConversation(CONV)

    expect(kinds()).toEqual(['agent', 'interrupted'])
    expect(chat.cutOffFor(CONV)?.reason).toBe('app-quit')
    await vi.waitFor(() => expect(added()).toHaveLength(2))
    expect(added()[0]).toMatchObject({ id: 'a1', content: 'half an answer' })
    expect(added()[1].role).toBe('system')
  })

  it('blames the closed space for one that started since Kleron did', async () => {
    load(row([text('x')], new Date(performance.timeOrigin + 60_000).toISOString()))
    await chat.hydrateConversation(CONV)
    expect(chat.cutOffFor(CONV)?.reason).toBe('space-closed')
  })

  it('carries on in the same reply when its turn is still running', async () => {
    load(row([text('hel')]))
    live([{ type: 'turn:start' }, { type: 'agent:reasoning', content: 'hello' }])
    await chat.hydrateConversation(CONV)
    h.emitParserEvent(streamEvent('turn:end', TERM))
    await vi.waitFor(() => expect(added()).toHaveLength(1))
    expect(kinds()).toEqual(['agent'])
    expect(added()[0]).toMatchObject({ id: 'a1', content: 'hello', parts: [text('hello')] })
  })

  it('takes from the saved reply what a long turn pushed out of the journal', async () => {
    load(row([text('start'), tool('a'), result('a'), tool('b')]))
    live(
      [
        { type: 'turn:start' },
        { type: 'agent:tool-result', callId: 'a', content: 'ok' },
        { type: 'agent:tool-use', toolName: 'Bash', callId: 'b', message: 'Bash: b' },
        { type: 'agent:tool-result', callId: 'b', content: 'ok' }
      ],
      true
    )
    await chat.hydrateConversation(CONV)
    h.emitParserEvent(streamEvent('turn:end', TERM))
    await vi.waitFor(() => expect(added()).toHaveLength(1))
    const parts = added()[0].parts ?? []
    expect(parts.map((p) => ('callId' in p ? `${p.type} ${p.callId}` : p.type))).toEqual([
      'text',
      'tool-use a',
      'tool-result a',
      'tool-use b',
      'tool-result b'
    ])
  })

  it('finishes it quietly when its turn ended while the window was reloading', async () => {
    load(row([text('done')]))
    ;(h.api.claudeStreamIsAlive as Mock).mockResolvedValueOnce(true)
    ;(h.api.claudeStreamGetActiveTurn as Mock).mockResolvedValueOnce(null)
    await chat.hydrateConversation(CONV)
    expect(kinds()).toEqual(['agent'])
    await vi.waitFor(() => expect(added()).toHaveLength(1))
  })
})

describe('joinReplay', () => {
  const events = [{ type: 'turn:start' }, { type: 'agent:tool-use', callId: 'z' }] as StreamEvent[]

  it('trusts a journal that has the whole turn', () => {
    expect(joinReplay([text('a')], { events })).toEqual({ head: [], events })
  })

  it('keeps both when they share no tool call', () => {
    expect(joinReplay([text('a')], { events, truncated: true })).toEqual({
      head: [text('a')],
      events
    })
  })
})

describe('samePart', () => {
  it('sees a changed, added or dropped field', () => {
    expect(samePart(text('a'), text('a'))).toBe(true)
    expect(samePart(text('a'), text('b'))).toBe(false)
    expect(samePart(tool('a'), { ...tool('a'), filePath: 'x' } as ChatMessagePart)).toBe(false)
    expect(samePart({ ...tool('a'), filePath: 'x' } as ChatMessagePart, tool('a'))).toBe(false)
  })
})
