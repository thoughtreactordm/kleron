import { beforeEach, describe, expect, it } from 'vitest'
import { flushFrame, setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { destroyStdoutParser, initStdoutParser } from '../../utils/stdoutParser'

// A finished background command can wake the CLI just as you send a message. Two replies are then
// open on one terminal: the one it woke up for, and yours, which it answers next.

const CONV = 'conv-woken'
const TERM = streamTerminal(CONV)

describe('a message sent while the agent wakes by itself', () => {
  let h: ApiMock
  let chat: ReturnType<typeof useChatStore>

  beforeEach(() => {
    h = setupHarness()
    chat = useChatStore()
    chat.currentConversationId = CONV
    initStdoutParser()
    return () => destroyStdoutParser()
  })

  it('gets its whole reply after the other turn ends', async () => {
    const emit = (...args: Parameters<typeof streamEvent>): void =>
      h.emitParserEvent(streamEvent(...args))

    emit('turn:start', TERM)
    chat.addMessageTo(CONV, { id: 'u1', role: 'user', content: 'question', timestamp: 't' })
    chat.startAgentMessage(TERM, 'Claude')
    emit('agent:reasoning', TERM, { content: 'about the command' })
    emit('turn:end', TERM)
    expect(chat.isStreamingFor(CONV)).toBe(true)

    emit('turn:start', TERM)
    emit('agent:thinking', TERM, { content: 'hm' })
    emit('agent:reasoning', TERM, { content: 'looking' })
    emit('agent:tool-use', TERM, { toolName: 'Bash', callId: 'c1', toolInput: { command: 'ls' } })
    emit('agent:tool-result', TERM, { callId: 'c1', content: 'files' })
    emit('agent:reasoning', TERM, { content: 'the answer' })
    await flushFrame()
    emit('turn:end', TERM)

    const messages = chat.getMessagesFor(CONV)
    expect(messages.map((m) => m.role)).toEqual(['agent', 'user', 'agent'])
    expect(messages[0].content).toBe('about the command')
    expect(messages[2].parts?.map((p) => p.type)).toEqual([
      'thinking',
      'text',
      'tool-use',
      'tool-result',
      'text'
    ])
    expect(chat.isStreamingFor(CONV)).toBe(false)
  })
})
