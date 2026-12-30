import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { flushFrame, setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { destroyStdoutParser, initStdoutParser } from '../../utils/stdoutParser'
import { stopMarkerKind } from '../../utils/conversationHistory'
import type { ChatMessage } from '../../types'

// A turn that something other than Stop ended leaves an `interrupted` marker with the reason.

const CONV = 'conv-cut'
const TERM = streamTerminal(CONV)

describe('a turn cut off by something other than Stop', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  const kinds = (): string[] => chat.getMessagesFor(CONV).map((m) => stopMarkerKind(m) ?? m.role)
  const reason = (): string | undefined => chat.cutOffFor(CONV)?.reason
  const notified = (): string[] =>
    (h.api.notify as Mock).mock.calls.map((c) => (c[0] as { type: string }).type)

  async function startTurn(output = 'half an answer'): Promise<void> {
    chat.currentConversationId = CONV
    const prompt: ChatMessage = {
      id: 'u1',
      role: 'user',
      content: 'do it',
      timestamp: '2026-12-22T00:00:00Z'
    }
    chat.addMessageTo(CONV, prompt)
    chat.startAgentMessage(TERM, 'Claude')
    if (output) h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: output }))
    await flushFrame()
  }

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    initStdoutParser()
    return () => destroyStdoutParser()
  })

  it('says why after the reply, saves it behind the reply, and raises one notification', async () => {
    await startTurn()
    chat.endSession(CONV, 'worktree-lost')
    h.emitParserEvent(streamEvent('agent:complete', TERM))

    expect(kinds()).toEqual(['user', 'agent', 'interrupted'])
    expect(reason()).toBe('worktree-lost')
    expect(notified()).toEqual(['turnError'])
    expect(chat.getSessionStatus(CONV)).toBe('error')

    const add = h.api.chatAddMessage as Mock
    await vi.waitFor(() => expect(add).toHaveBeenCalledTimes(2))
    expect(add.mock.calls.map((c) => (c[1] as ChatMessage).role)).toEqual(['agent', 'system'])
    expect((add.mock.calls[1][1] as ChatMessage).parts).toEqual([
      { type: 'cut-off', reason: 'worktree-lost' }
    ])
  })

  it('drops a reply that never had any output', async () => {
    await startTurn('')
    chat.endSession(CONV, 'worktree-lost')
    h.emitParserEvent(streamEvent('agent:complete', TERM))

    expect(kinds()).toEqual(['user', 'interrupted'])
  })

  it('is no failure when the user switched models', async () => {
    await startTurn()
    chat.endSession(CONV, 'model-switch')
    h.emitParserEvent(streamEvent('agent:complete', TERM))

    expect(reason()).toBe('model-switch')
    expect(notified()).toEqual([])
    expect(chat.getSessionStatus(CONV)).toBe('closed')
  })

  it('marks a crash that left work behind, but not one before any output', async () => {
    await startTurn()
    h.emitParserEvent(streamEvent('agent:error', TERM, { message: 'exited with code 1' }))
    await flushFrame()
    expect(kinds()).toEqual(['user', 'agent', 'interrupted'])
    expect(reason()).toBe('error-reap')
    expect(notified()).toEqual(['turnError'])
  })

  it('leaves an error before any output to its own card and Retry', async () => {
    await startTurn('')
    h.emitParserEvent(streamEvent('agent:error', TERM, { message: 'not signed in' }))
    await flushFrame()
    expect(kinds()).toEqual(['user', 'agent'])
  })

  it('adds nothing when a turn finishes, when a session ends between turns, or after Stop', async () => {
    await startTurn()
    h.emitParserEvent(streamEvent('turn:end', TERM))
    chat.endSession(CONV, 'worktree-lost')
    h.emitParserEvent(streamEvent('agent:complete', TERM))
    expect(kinds()).toEqual(['user', 'agent'])

    chat.startAgentMessage(TERM, 'Claude')
    h.emitParserEvent(streamEvent('agent:reasoning', TERM, { content: 'more' }))
    await flushFrame()
    chat.stopCurrentTurn(CONV, { reason: 'user' })
    h.emitParserEvent(streamEvent('agent:complete', TERM))
    expect(kinds()).toEqual(['user', 'agent', 'agent', 'stopped'])
  })

  it('stops offering Continue once the chat moves on', async () => {
    await startTurn()
    chat.endSession(CONV, 'worktree-lost')
    h.emitParserEvent(streamEvent('agent:complete', TERM))
    expect(chat.cutOffFor(CONV)).not.toBeNull()

    chat.startAgentMessage(TERM, 'Claude')
    expect(chat.cutOffFor(CONV)).toBeNull()
  })

  it('Rewind takes the marker away with its turn', async () => {
    await startTurn()
    chat.endSession(CONV, 'worktree-lost')
    h.emitParserEvent(streamEvent('agent:complete', TERM))

    await chat.removeFrom(CONV, chat.getMessagesFor(CONV)[0].id)
    expect(kinds()).toEqual([])
  })
})

describe('a chat whose last prompt was never answered', () => {
  const page = (timestamp: string): object => ({
    messages: [{ id: 'u1', role: 'user', content: 'do it', timestamp, sortOrder: 0, parts: [] }],
    hasMore: false,
    nextBeforeSortOrder: null
  })

  async function open(timestamp: string, alive: boolean): Promise<(string | null)[]> {
    const h = setupHarness()
    ;(h.api.chatGetMessages as Mock).mockResolvedValueOnce(page(timestamp))
    ;(h.api.chatGetConversation as Mock).mockResolvedValueOnce({ id: 'conv-old', title: 'Old' })
    ;(h.api.claudeStreamIsAlive as Mock).mockResolvedValueOnce(alive)
    const chat = useChatStore()
    await chat.hydrateConversation('conv-old')
    return chat.getMessagesFor('conv-old').map(stopMarkerKind)
  }

  const before = new Date(performance.timeOrigin - 60_000).toISOString()

  it('says Kleron closed, if it was sent before this start and no session is running', async () => {
    expect(await open(before, false)).toEqual([null, 'interrupted'])
    expect(await open(before, true)).toEqual([null])
    expect(await open(new Date().toISOString(), false)).toEqual([null])
  })
})
