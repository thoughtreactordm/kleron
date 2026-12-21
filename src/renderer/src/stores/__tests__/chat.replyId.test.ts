import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

// ---------------------------------------------------------------------------
// The renderer's half of R1-10 (spec-kleron-remote). Main writes a streamed
// turn's reply row itself, so a turn driven from a phone survives a reload with
// no desktop renderer listening. For the two writes to be one row, the bubble
// takes the id the turn itself names and the desk's write replaces rather than
// inserts.
// ---------------------------------------------------------------------------

type Chat = ReturnType<typeof useChatStore>

function bubble(chat: Chat): Chat['messages'][number] {
  return chat.messages.filter((m) => m.role === 'agent').at(-1)!
}

function lastAdd(h: ApiMock): unknown[] {
  return (h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls.at(-1)!
}

describe('a streamed reply is one row, written by main and by the desk', () => {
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

  it("the bubble takes the turn's own reply id, and the id the composer held is stale", () => {
    const convId = 'conv-adopt'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    // The composer opens the bubble at send time, before any turn:start.
    const sendTimeId = chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 4242 }))

    expect(bubble(chat).id).toBe(`reply-${term}-4242`)
    expect(chat.messages.some((m) => m.id === sendTimeId)).toBe(false)
  })

  it('a bubble opened by the turn itself is named by it too', () => {
    const convId = 'conv-resume'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId

    // No bubble yet: an unsolicited auto-resume after a background task.
    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 77, agentLabel: 'Claude' }))

    expect(bubble(chat).id).toBe(`reply-${term}-77`)
  })

  it('each bubble of a permission-paused turn is named by its own turn', async () => {
    const convId = 'conv-pause'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 100 }))
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'before the prompt' }))
    await flushFrame()
    // The prompt closes the turn, and the bubble with it.
    h.emitParserEvent(streamEvent('turn:waiting', term))
    await flushFrame()
    expect(bubble(chat).id).toBe(`reply-${term}-100`)
    expect(bubble(chat).streaming).toBe(false)

    // The decision opens a fresh bubble, which the next turn names in turn.
    chat.recordPermissionDecision(convId, 'Approved')
    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 900 }))

    expect(bubble(chat).id).toBe(`reply-${term}-900`)
    expect(chat.messages.filter((m) => m.role === 'agent').map((m) => m.id)).toEqual([
      `reply-${term}-100`,
      `reply-${term}-900`
    ])
  })

  it('a second turn on a live bubble renames it, as the journal renames its entry', async () => {
    const convId = 'conv-restart'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude')

    // Claude drops a stopped turn's closer when a newer message is sent before
    // it ends, so a second `turn:start` can land on a bubble that never closed.
    // `TurnJournal.record` starts a fresh entry on it; the bubble follows, or
    // main would name the row from the second turn and this from the first.
    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 10 }))
    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 20 }))

    expect(bubble(chat).id).toBe(`reply-${term}-20`)
    expect(chat.messages.filter((m) => m.role === 'agent')).toHaveLength(1)
  })

  it("the desk's write replaces main's row instead of inserting beside it", async () => {
    const convId = 'conv-replace'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Claude')

    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 500 }))
    h.emitParserEvent(streamEvent('agent:reasoning', term, { content: 'an answer' }))
    await flushFrame()
    h.emitParserEvent(streamEvent('turn:end', term))

    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    const [conversationId, input] = lastAdd(h) as [string, { id: string; onConflict?: string }]
    expect(conversationId).toBe(convId)
    expect(input.id).toBe(`reply-${term}-500`)
    expect(input.onConflict).toBe('replace')
  })

  it('an out-of-turn background completion is written under the same derived id', async () => {
    const convId = 'conv-bg'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.markPersistentStream(convId)

    h.emitParserEvent(
      streamEvent('agent:background-complete', term, {
        timestamp: 8080,
        callId: 'run-7',
        content: 'the run finished'
      })
    )

    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    const [, input] = lastAdd(h) as [string, { id: string; onConflict?: string }]
    expect(input.id).toBe(`bg-${term}-run-7`)
    expect(input.onConflict).toBe('replace')
  })

  it('a command bubble with no output is still removed after its id changed', async () => {
    const convId = 'conv-command'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    // `/compact` and friends: a bubble that is deleted when the turn adds nothing.
    chat.markCommandBubble(chat.startAgentMessage(term, 'Claude'))

    h.emitParserEvent(streamEvent('turn:start', term, { timestamp: 31 }))
    h.emitParserEvent(streamEvent('turn:end', term))
    await flushFrame()

    expect(chat.messages.filter((m) => m.role === 'agent')).toEqual([])
    expect(h.api.chatAddMessage).not.toHaveBeenCalled()
  })
})
