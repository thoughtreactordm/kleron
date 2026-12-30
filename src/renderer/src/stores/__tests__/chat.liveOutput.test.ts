import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushFrame, setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { destroyStdoutParser, initStdoutParser } from '../../utils/stdoutParser'
import { useChatStore } from '../chat'

const diag = vi.hoisted(() => vi.fn())
vi.mock('@renderer/diagnostics/install', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/diagnostics/install')>()),
  diagEvent: diag
}))

const CONV = 'conv-live'
const TERM = streamTerminal(CONV)

describe('output with no open reply', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  const emit = (...args: Parameters<typeof streamEvent>): void =>
    h.emitParserEvent(streamEvent(...args))
  const open = (conv = CONV): string[] =>
    chat
      .getMessagesFor(conv)
      .filter((m) => m.streaming)
      .map((m) => m.id)
  const dropped = (): unknown[] => diag.mock.calls.filter(([tag]) => tag === 'chat:parts-dropped')

  beforeEach(() => {
    diag.mockReset()
    h = setupHarness()
    h.api.claudeStreamInterrupt = vi.fn(async () => {})
    chat = useChatStore()
    chat.currentConversationId = CONV
    initStdoutParser()
    return () => destroyStdoutParser()
  })

  /** A turn is running in main, and the chat has closed its reply, as a rejected send does. */
  function loseReply(): void {
    chat.startAgentMessage(TERM, 'Claude', undefined, 'claude-opus', 'claude')
    emit('turn:start', TERM)
    chat.completeAgentMessage(TERM, false, 'error')
    expect(open()).toEqual([])
  }

  it('still counts as running, so Stop is offered and works', () => {
    loseReply()
    expect(chat.isStreamingFor(CONV)).toBe(true)

    chat.stopCurrentTurn(CONV, { reason: 'user' })
    expect(h.api.claudeStreamInterrupt).toHaveBeenCalledWith(CONV, { endCommands: true })
    expect(chat.isStreamingFor(CONV)).toBe(false)
  })

  it.each([
    ['text', 'agent:reasoning', { content: 'hello' }],
    ['a thought', 'agent:thinking', { content: 'hm' }],
    ['a tool call', 'agent:tool-use', { toolName: 'Bash', callId: 'c1' }],
    ['a tool result', 'agent:tool-result', { callId: 'c1', content: 'files' }]
  ] as const)('%s opens one reply and lands in it', async (_what, type, extra) => {
    loseReply()
    emit(type, TERM, extra)
    emit('agent:reasoning', TERM, { content: ' and more' })
    await flushFrame()

    expect(open()).toHaveLength(1)
    expect(chat.getMessagesFor(CONV).at(-1)?.parts?.length).toBeGreaterThan(0)
    expect(dropped()).toEqual([])

    emit('turn:end', TERM)
    expect(open()).toEqual([])
    expect(chat.getMessagesFor(CONV).at(-1)?.content).toContain('and more')
    expect(chat.isStreamingFor(CONV)).toBe(false)
  })

  it('shows what arrived just before the turn ended', () => {
    loseReply()
    emit('agent:reasoning', TERM, { content: 'the answer' })
    emit('turn:end', TERM)

    expect(chat.getMessagesFor(CONV).at(-1)).toMatchObject({
      content: 'the answer',
      streaming: false
    })
  })

  it.each([
    ['turn:end', () => emit('turn:end', TERM)],
    ['turn:waiting', () => emit('turn:waiting', TERM, { pendingTasks: [] })],
    ['agent:complete', () => emit('agent:complete', TERM)],
    ['agent:error', () => emit('agent:error', TERM, { message: 'died' })],
    ['Stop', () => chat.stopCurrentTurn(CONV, { reason: 'user' })],
    ['a session end', () => chat.endSession(CONV, 'user-stop')],
    ['an idle timeout', () => h.emitStreamIdleEnd({ conversationId: CONV, terminalId: TERM })]
  ])('a late event after %s opens nothing', async (_what, end) => {
    chat.startAgentMessage(TERM, 'Claude')
    emit('turn:start', TERM)
    emit('agent:reasoning', TERM, { content: 'done' })
    end()
    const before = chat.getMessagesFor(CONV).length

    emit('agent:tool-result', TERM, { callId: 'late', content: 'late' })
    chat.ingestStreamEvent(streamEvent('agent:reasoning', TERM, { content: 'late' }))
    await flushFrame()

    expect(chat.getMessagesFor(CONV)).toHaveLength(before)
  })

  it('leaves a retired reply out', async () => {
    const first = chat.startAgentMessage(TERM, 'Claude')
    chat.ensureConvState(CONV).awaitingPlaceholderId = null
    chat.startAgentMessage(TERM, 'Claude')
    emit('turn:start', TERM)
    emit('agent:reasoning', TERM, { content: 'answer' })
    await flushFrame()

    // The turn names the reply it answers in (R1-10), so only the count and the output tell.
    expect(open()).toHaveLength(1)
    expect(chat.getMessagesFor(CONV)).toHaveLength(1)
    expect(chat.getMessagesFor(CONV)[0].id).not.toBe(first)
    expect(chat.getMessagesFor(CONV)[0].parts).toHaveLength(1)
  })

  it('opens nothing for an executor session or the draft', async () => {
    for (const conv of ['exec-1', '__draft__']) {
      chat.ingestStreamEvent(streamEvent('turn:start', streamTerminal(conv)))
      chat.ingestStreamEvent(
        streamEvent('agent:reasoning', streamTerminal(conv), { content: 'hidden' })
      )
    }
    await flushFrame()
    expect(open('exec-1')).toEqual([])
    expect(open(null as unknown as string)).toEqual([])
  })

  it('records a dropped part once per turn, with ids', async () => {
    chat.startAgentMessage(TERM, 'Claude')
    emit('turn:start', TERM)
    emit('turn:end', TERM)
    for (const callId of ['a', 'b', 'c']) {
      emit('agent:tool-result', TERM, { callId, content: 'late' })
      await flushFrame()
    }
    expect(dropped()).toEqual([
      [
        'chat:parts-dropped',
        expect.any(String),
        { conversationId: CONV, terminalId: TERM, types: ['tool-result'] },
        'warn'
      ]
    ])

    emit('turn:start', TERM)
    emit('turn:end', TERM)
    emit('agent:tool-result', TERM, { callId: 'd', content: 'late' })
    await flushFrame()
    expect(dropped()).toHaveLength(2)
  })
})
