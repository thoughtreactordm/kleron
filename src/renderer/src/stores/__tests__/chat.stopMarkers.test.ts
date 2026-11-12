import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, flushFrame, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'
import { STOP_MARKER_LABEL, STOP_MARKER_TOKEN } from '@shared/chatStopMarker'
import {
  displayTextOf,
  foldStopMarkers,
  NO_OUTPUT_PLACEHOLDER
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
    // The row holds a machine token; the label is only ever display.
    expect(chat.messages[1].content).toBe(STOP_MARKER_TOKEN.cancelled)
    expect(displayTextOf(chat.messages[1])).toBe(STOP_MARKER_LABEL.cancelled)
    expect(foldStopMarkers(chat.messages)).toEqual([{ msg: chat.messages[0], mark: 'cancelled' }])
    expect(chat.isStreamingFor(CONV)).toBe(false)

    await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalled())
    const rows = persisted()
    expect(rows.map((m) => [m.role, m.content])).toEqual([['system', STOP_MARKER_TOKEN.cancelled]])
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
    expect(chat.messages[2].content).toBe(STOP_MARKER_TOKEN.stopped)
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
    expect(chat.messages[2].content).toBe(STOP_MARKER_TOKEN.stopped)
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
    expect(chat.retryTargetIdFor(CONV)).toBe('a0')

    startTurn()
    chat.stopCurrentTurn(CONV, { reason: 'user' })

    // Retry would remove 'a0' and its prompt, not the cancelled turn.
    expect(chat.retryTargetIdFor(CONV)).toBeNull()
    // The general accessor keeps its meaning.
    expect(chat.lastAgentMessageIdFor(CONV)).toBe('a0')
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

  describe('write order and reload', () => {
    type Row = ChatMessage & { sortOrder: number }
    const asRows = (): Row[] => persisted() as Row[]
    const add = (): ReturnType<typeof vi.fn> => h.api.chatAddMessage as ReturnType<typeof vi.fn>
    /** Hold the next SQLite write until the returned function is called. */
    function holdNextWrite(): () => void {
      let release: () => void = () => undefined
      add().mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
      return () => release()
    }
    /** What a reload sees: rows by load order, folded. */
    const reloaded = (rows: Row[]): ReturnType<typeof foldStopMarkers<ChatMessage>> =>
      foldStopMarkers([...rows].sort((a, b) => a.sortOrder - b.sortOrder))

    it('a cancelled marker is written after a slow prompt write and sorts after the prompt', async () => {
      chat.currentConversationId = CONV
      const prompt = user('u1', 'do the thing')
      chat.addMessageTo(CONV, prompt)
      const release = holdNextWrite()
      void chat.persistMessage(CONV, prompt) // the send-time write, still in flight
      chat.lastSubmittedPrompt = 'do the thing'
      chat.startAgentMessage(TERM, 'Claude')

      chat.stopCurrentTurn(CONV, { reason: 'user' })
      await flushFrame()
      // The marker waits for the prompt's write rather than racing it.
      expect(add()).toHaveBeenCalledTimes(1)

      release()
      await vi.waitFor(() => expect(add()).toHaveBeenCalledTimes(2))
      const rows = asRows()
      expect(rows.map((r) => r.id)[0]).toBe('u1')
      expect(rows[1].sortOrder).toBeGreaterThan(rows[0].sortOrder)
      expect(reloaded(rows).map((r) => [r.msg.role, r.mark])).toEqual([['user', 'cancelled']])
    })

    it('a stopped marker is written after the slow reply it marks and sorts after it', async () => {
      chat.currentConversationId = CONV
      const prompt = user('u1', 'do the thing')
      chat.addMessageTo(CONV, prompt)
      chat.lastSubmittedPrompt = 'do the thing'
      chat.startAgentMessage(TERM, 'Claude')
      h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'partial' }))
      await flushFrame()
      const release = holdNextWrite() // the reply's write, still in flight

      chat.stopCurrentTurn(CONV, { reason: 'user' })
      await flushFrame()
      await vi.waitFor(() => expect(add()).toHaveBeenCalledTimes(1))
      // Only the reply has been issued; the marker waits behind it.
      expect(asRows()[0].role).toBe('agent')

      release()
      await vi.waitFor(() => expect(add()).toHaveBeenCalledTimes(2))
      const rows = asRows()
      expect(rows[1].content).toBe(STOP_MARKER_TOKEN.stopped)
      expect(rows[1].sortOrder).toBeGreaterThan(rows[0].sortOrder)
      const all = [{ ...prompt, sortOrder: 0 }, ...rows]
      expect(reloaded(all).map((r) => [r.msg.role, r.mark])).toEqual([
        ['user', undefined],
        ['agent', 'stopped']
      ])
    })
  })

  describe('which turn a Stop applies to', () => {
    it('two rapid Stops leave exactly one marker and restore the prompt once', async () => {
      startTurn()

      const first = chat.stopCurrentTurn(CONV, { reason: 'user' })
      chat.setDraftFor(CONV, '')
      const second = chat.stopCurrentTurn(CONV, { reason: 'user' })

      expect(first).toBe('do the thing')
      expect(second).toBe('')
      expect(chat.draftFor(CONV)).toBe('')
      expect(chat.messages.map((m) => m.role)).toEqual(['user', 'system'])
      await vi.waitFor(() => expect(h.api.chatAddMessage).toHaveBeenCalledTimes(1))
    })

    it('a second Stop does not mark a reply that already finished', () => {
      startTurn()
      h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'whole answer' }))
      h.emitParserEvent(streamEvent('turn:end', TERM))

      expect(chat.stopCurrentTurn(CONV, { reason: 'user' })).toBe('')

      expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent'])
      expect(chat.draftFor(CONV)).toBe('')
    })

    it('Stop with no turn running marks nothing and restores nothing', () => {
      chat.currentConversationId = CONV
      chat.addMessageTo(CONV, user('u1', 'old prompt'))
      chat.lastSubmittedPrompt = 'old prompt'

      expect(chat.stopCurrentTurn(CONV, { reason: 'user' })).toBe('')

      expect(chat.messages.map((m) => m.role)).toEqual(['user'])
      expect(chat.draftFor(CONV)).toBe('')
    })

    it("stopping a background conversation acts on that conversation's own state", () => {
      const BG = 'conv-bg'
      chat.currentConversationId = BG
      chat.addMessageTo(BG, user('b1', 'background prompt'))
      chat.lastSubmittedPrompt = 'background prompt'
      chat.startAgentMessage(streamTerminal(BG), 'Claude')

      chat.currentConversationId = CONV
      chat.addMessageTo(CONV, user('f1', 'focused prompt'))
      chat.lastSubmittedPrompt = 'focused prompt'
      chat.startAgentMessage(TERM, 'Claude')
      chat.setDraftFor(CONV, 'typing here')

      chat.stopCurrentTurn(BG, { reason: 'user' })

      expect(chat.getMessagesFor(BG).map((m) => m.role)).toEqual(['user', 'system'])
      expect(chat.draftFor(BG)).toBe('background prompt')
      // The focused conversation is untouched and still running.
      expect(chat.messages.map((m) => m.role)).toEqual(['user', 'agent'])
      expect(chat.draftFor(CONV)).toBe('typing here')
      expect(chat.lastSubmittedPrompt).toBe('focused prompt')
      expect(chat.isStreamingFor(CONV)).toBe(true)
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
