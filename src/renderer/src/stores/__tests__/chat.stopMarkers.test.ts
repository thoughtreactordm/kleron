import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import {
  foldStopMarkers,
  NO_OUTPUT_PLACEHOLDER,
  STOP_MARKER_CONTENT
} from '../../utils/conversationHistory'
import type { ChatMessage } from '../../types'

// ---------------------------------------------------------------------------
// A user Stop: an agent bubble that never produced anything (thinking aside)
// is removed and the prompt marked "Cancelled"; a reply cut off after real
// output is kept and marked "Stopped by you". A queue push over a turn is not a
// cancel. Both markers are persisted `system` rows folded into badges.
// ---------------------------------------------------------------------------

const CONV = 'conv-stop'
const TERM = streamTerminal(CONV)

function user(id: string, content: string): ChatMessage {
  return { id, role: 'user', content, timestamp: '2026-11-12T00:00:00Z' }
}

describe('stopping a turn: cancelled and stopped markers', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  /** Rows handed to SQLite, in call order. */
  function persisted(): ChatMessage[] {
    return (h.api.chatAddMessage as ReturnType<typeof vi.fn>).mock.calls.map(
      (c) => c[1] as ChatMessage
    )
  }

  /** A sent prompt with the agent's bubble open and nothing streamed yet. */
  function startTurn(prompt = 'do the thing'): string {
    chat.currentConversationId = CONV
    chat.addMessageTo(CONV, user('u1', prompt))
    chat.lastSubmittedPrompt = prompt
    return chat.startAgentMessage(TERM, 'Claude')
  }

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
    return () => destroyStdoutParser()
  })

  it('nothing produced: removes the bubble, marks the prompt cancelled, restores the prompt', async () => {
    startTurn()

    const prompt = chat.stopCurrentTurn(CONV, { reason: 'user' })

    expect(prompt).toBe('do the thing')
    expect(chat.draftFor(CONV)).toBe('do the thing')
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'system'])
    expect(chat.messages[1].content).toBe(STOP_MARKER_CONTENT.cancelled)
    expect(foldStopMarkers(chat.messages)).toEqual([{ msg: chat.messages[0], mark: 'cancelled' }])
    expect(chat.isStreamingFor(CONV)).toBe(false)

    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    const rows = persisted()
    expect(rows.map((m) => [m.role, m.content])).toEqual([['system', 'Cancelled']])
    expect(rows.some((m) => m.content === NO_OUTPUT_PLACEHOLDER)).toBe(false)
  })

  it('a late turn:end after the stop adds no bubble and no completed text', async () => {
    startTurn()
    chat.stopCurrentTurn(CONV, { reason: 'user' })

    h.emitParserEvent(streamEvent('turn:end', TERM))
    await flushFrame()

    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'system'])
  })

  it('only thinking so far counts as nothing produced', () => {
    startTurn()
    h.emitParserEvent(streamEvent('agent:thinking', TERM, { content: 'hmm' }))

    chat.stopCurrentTurn(CONV, { reason: 'user' })

    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'system'])
    expect(chat.draftFor(CONV)).toBe('do the thing')
  })

  it('after text: keeps the bubble, marks it stopped, restores the prompt, leaves the prompt unmarked', async () => {
    const agentId = startTurn()
    h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'Half an answ' }))
    await flushFrame()

    const prompt = chat.stopCurrentTurn(CONV, { reason: 'user' })

    expect(prompt).toBe('do the thing')
    expect(chat.draftFor(CONV)).toBe('do the thing')
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent', 'system'])
    expect(chat.messages[2].content).toBe(STOP_MARKER_CONTENT.stopped)
    const rows = foldStopMarkers(chat.messages)
    expect(rows).toHaveLength(2)
    expect(rows[0].mark).toBeUndefined()
    expect(rows[1]).toMatchObject({ msg: { id: agentId }, mark: 'stopped' })
    expect(chat.messages[1].content).toBe('Half an answ')

    await vi.waitFor(() =>
      expect(
        persisted()
          .map((m) => m.role)
          .sort()
      ).toEqual(['agent', 'system'])
    )
  })

  it('after a tool call: keeps the bubble and marks it stopped', async () => {
    startTurn()
    h.emitParserEvent(streamEvent('agent:tool-use', TERM, { toolName: 'Read', callId: 't1' }))
    await flushFrame()

    chat.stopCurrentTurn(CONV, { reason: 'user' })

    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent', 'system'])
    expect(foldStopMarkers(chat.messages).map((r) => r.mark)).toEqual([undefined, 'stopped'])
  })

  it('a part that arrives in the frame of the stop is kept and makes it a partial stop', () => {
    startTurn()
    // No flushFrame: the delta is still buffered when Stop lands.
    h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'just arrived' }))

    chat.stopCurrentTurn(CONV, { reason: 'user' })

    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent', 'system'])
    expect(chat.messages[1].content).toBe('just arrived')
    expect(chat.messages[2].content).toBe(STOP_MARKER_CONTENT.stopped)
  })

  it('offers no Retry on the earlier reply once a cancelled prompt follows it', () => {
    chat.currentConversationId = CONV
    chat.addMessageTo(CONV, user('u0', 'earlier'))
    chat.addMessageTo(CONV, {
      id: 'a0',
      role: 'agent',
      content: 'earlier answer',
      timestamp: '2026-11-12T00:00:00Z'
    })
    expect(chat.lastAgentMessageIdFor(CONV)).toBe('a0')

    startTurn()
    chat.stopCurrentTurn(CONV, { reason: 'user' })

    // Retry would remove 'a0' and its prompt, not the cancelled turn.
    expect(chat.lastAgentMessageIdFor(CONV)).toBeNull()
  })

  it('does not overwrite a composer the user is already typing in', () => {
    startTurn()
    chat.setDraftFor(CONV, 'follow-up in progress')

    const prompt = chat.stopCurrentTurn(CONV, { reason: 'user' })

    expect(prompt).toBe('do the thing')
    expect(chat.draftFor(CONV)).toBe('follow-up in progress')
    // The prompt is still marked cancelled; it just is not handed back.
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'system'])
  })

  describe('queue push', () => {
    it('over an empty turn: removes the bubble silently, no markers, prompt not restored', async () => {
      startTurn()

      chat.stopCurrentTurn(CONV, { pauseQueue: false, endCommands: false, reason: 'push' })

      expect(chat.messages.map((m) => m.role)).toEqual(['user'])
      expect(chat.draftFor(CONV)).toBe('')
      expect(chat.isStreamingFor(CONV)).toBe(false)
      expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith(CONV, { endCommands: false })
      await flushFrame()
      expect(h.api.chatAddMessage).not.toHaveBeenCalled()
    })

    it('over a partial turn: closes the bubble as before, no markers, prompt not restored', async () => {
      startTurn()
      h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'partial' }))
      await flushFrame()

      chat.stopCurrentTurn(CONV, { pauseQueue: false, endCommands: false, reason: 'push' })

      expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent'])
      expect(chat.messages[1].content).toBe('partial')
      expect(chat.draftFor(CONV)).toBe('')
    })
  })

  describe('turns that end without a user Stop', () => {
    it('a genuine empty finish keeps the completed text and adds no marker', () => {
      const id = startTurn()

      h.emitParserEvent(streamEvent('agent:complete', TERM))

      expect(chat.messages.find((m) => m.id === id)?.content).toBe(NO_OUTPUT_PLACEHOLDER)
      expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent'])
    })

    it('an error keeps its error part and adds no marker', async () => {
      const id = startTurn()

      h.emitParserEvent(streamEvent('agent:error', TERM, { message: 'boom' }))
      await flushFrame()

      const msg = chat.messages.find((m) => m.id === id)!
      expect(msg.parts?.some((p) => p.type === 'error')).toBe(true)
      expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent'])
    })

    it('a legacy stop (no reason) still closes the bubble with the old wording', () => {
      const id = startTurn()

      chat.stopCurrentTurn(CONV)

      expect(chat.messages.find((m) => m.id === id)?.content).toBe(NO_OUTPUT_PLACEHOLDER)
    })
  })

  it('markers survive a reload: loading the persisted rows folds them back into badges', async () => {
    // First thread: a cancelled prompt, then a prompt stopped after output.
    startTurn('first prompt')
    chat.stopCurrentTurn(CONV, { reason: 'user' })
    chat.addMessageTo(CONV, user('u2', 'second prompt'))
    chat.lastSubmittedPrompt = 'second prompt'
    chat.startAgentMessage(TERM, 'Claude')
    h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'some output' }))
    await flushFrame()
    chat.stopCurrentTurn(CONV, { reason: 'user' })
    await vi.waitFor(() => expect(persisted().length).toBe(3))

    // The rows as SQLite holds them, in thread order (the user rows were
    // persisted by the send path, which this test does not run).
    const rows = persisted()
    const markers = rows.filter((m) => m.role === 'system')
    const all: ChatMessage[] = [
      user('u1', 'first prompt'),
      markers[0],
      user('u2', 'second prompt'),
      rows.find((m) => m.role === 'agent')!,
      markers[1]
    ]
    ;(h.api.chatGetMessages as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      messages: all.map((m, i) => ({ ...m, parts: m.parts ?? [], sortOrder: i })),
      hasMore: false,
      nextBeforeSortOrder: null
    })

    await chat.switchConversation('conv-reloaded')

    expect(foldStopMarkers(chat.messages).map((r) => [r.msg.role, r.mark])).toEqual([
      ['user', 'cancelled'],
      ['user', undefined],
      ['agent', 'stopped']
    ])
  })
})
