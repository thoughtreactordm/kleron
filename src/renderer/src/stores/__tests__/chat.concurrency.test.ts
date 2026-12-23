import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useUsageStore } from '../usage'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

// ---------------------------------------------------------------------------
// B2 regression guards: per-conversation concurrency. These assert the FIXED
// behavior — they fail against the pre-B2 single-stream store and pass after
// the per-conversation refactor. Events route to the conversation that OWNS
// the emitting terminal, never to `currentConversationId` (pure UI focus).
// ---------------------------------------------------------------------------

describe('per-conversation concurrency (routes by terminal, not focus)', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
  })

  afterEach(() => {
    destroyStdoutParser()
  })

  function textOf(convId: string): string {
    chat.currentConversationId = convId
    const msg = chat.messages.find((m) => m.role === 'agent')
    return (msg?.parts?.find((p) => p.type === 'text') as { text: string } | undefined)?.text ?? ''
  }

  it('two conversations streaming at once: tokens land in the correct message', async () => {
    const a = streamTerminal('conv-A')
    const b = streamTerminal('conv-B')
    chat.currentConversationId = 'conv-A' // focus A; B streams in the background
    chat.startAgentMessage(a, 'Claude')
    chat.startAgentMessage(b, 'Claude')

    // Interleave deltas across the two live streams.
    h.emitParserEvent(streamEvent('agent:reasoning', a, { content: 'a1 ' }))
    h.emitParserEvent(streamEvent('agent:reasoning', b, { content: 'b1 ' }))
    h.emitParserEvent(streamEvent('agent:reasoning', a, { content: 'a2' }))
    h.emitParserEvent(streamEvent('agent:reasoning', b, { content: 'b2' }))

    // Deltas are buffered per terminal and flushed once per frame (WS20-5).
    await flushFrame()
    expect(textOf('conv-A')).toBe('a1 a2')
    expect(textOf('conv-B')).toBe('b1 b2')
  })

  it('session-id is attributed to the owning conversation, not the focused one', () => {
    const a = streamTerminal('conv-A')
    const b = streamTerminal('conv-B')
    chat.currentConversationId = 'conv-A' // A focused throughout
    chat.startAgentMessage(a, 'Claude')
    chat.startAgentMessage(b, 'Claude')

    // B (background) reports its CLI session id while A is focused.
    h.emitParserEvent(streamEvent('turn:start', b, { sessionId: 'sess-B' }))

    // Persisted to B, never to A.
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith('conv-B', {
      sessionIds: { claude: 'sess-B' }
    })
    expect(h.api.chatUpdateConversation).not.toHaveBeenCalledWith(
      'conv-A',
      expect.objectContaining({ sessionIds: expect.anything() })
    )
    // A's focused session state is untouched; B carries the id.
    expect(chat.chatSession.claudeSessionId).toBeUndefined()
    chat.currentConversationId = 'conv-B'
    expect(chat.chatSession.claudeSessionId).toBe('sess-B')
  })

  it('cost/usage is attributed to the owning terminal regardless of focus', () => {
    const usage = useUsageStore()
    const a = streamTerminal('conv-A')
    const b = streamTerminal('conv-B')
    chat.currentConversationId = 'conv-A'
    chat.startAgentMessage(a, 'Claude')
    chat.startAgentMessage(b, 'Claude')

    h.emitParserEvent(streamEvent('agent:usage', b, { contextUsedTokens: 4242 }))
    expect(usage.get(b)?.contextUsedTokens).toBe(4242)
    expect(usage.get(a)).toBeNull()
  })

  it('switching focus mid-stream never freezes or misroutes the background turn', async () => {
    const a = streamTerminal('conv-A')
    chat.currentConversationId = 'conv-A'
    chat.startAgentMessage(a, 'Claude')
    h.emitParserEvent(streamEvent('agent:reasoning', a, { content: 'a1 ' }))

    // Switch focus to a cold conversation while A is still streaming.
    await chat.switchConversation('conv-B')
    expect(chat.currentConversationId).toBe('conv-B')

    // A keeps streaming in the background and then completes — no freeze.
    h.emitParserEvent(streamEvent('agent:reasoning', a, { content: 'a2' }))
    h.emitParserEvent(streamEvent('agent:complete', a))

    // Tokens accumulated correctly in A (not leaked into focused B).
    expect(textOf('conv-A')).toBe('a1 a2')
    const aMsg = chat.messages.find((m) => m.role === 'agent')!
    expect(aMsg.streaming).toBe(false)
    expect(chat.getSessionStatus('conv-A')).toBe('closed')
  })
})

describe('per-conversation idle-timeout finalization', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(async () => {
    h = setupHarness()
    chat = useChatStore()
    // init() registers the onStreamIdleEnd handler.
    await chat.init()
  })

  it('a backgrounded stream that idle-times-out is finalized (no stuck spinner)', () => {
    const b = streamTerminal('conv-B')
    chat.currentConversationId = 'conv-A' // a different conversation is focused
    chat.startAgentMessage(b, 'Claude')
    chat.markPersistentStream('conv-B')

    h.emitStreamIdleEnd({ conversationId: 'conv-B', terminalId: b })

    // The background turn is finalized and reported as timed-out. Its empty bubble makes way for
    // the marker that says why.
    chat.currentConversationId = 'conv-B'
    expect(chat.messages.filter((m) => m.role === 'agent')).toEqual([])
    expect(chat.cutOffFor('conv-B')?.reason).toBe('idle')
    expect(chat.getSessionStatus('conv-B')).toBe('timed-out')
    expect(chat.hasPersistentStream('conv-B')).toBe(false)
  })
})
