import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setupHarness, streamEvent, streamTerminal, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { initStdoutParser, destroyStdoutParser } from '../../utils/stdoutParser'

// A bubble names the model that replied, not the composer pick or the CLI's own
// brand string ('claude' for every Claude turn).
describe('chat bubble labels follow the model that replied', () => {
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

  it('labels a self-started bubble from the event model and sets the brand', () => {
    const convId = 'conv-self-started'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    // A user-sent turn opens the conversation, then finishes.
    chat.startAgentMessage(term, 'Fable 5.2', 'simple-icons:claude', 'claude-fable-5-2', 'claude')
    h.emitParserEvent(streamEvent('turn:end', term))

    // The CLI wakes itself after a background task: no user send, so no bubble yet.
    h.emitParserEvent(
      streamEvent('turn:start', term, {
        agentLabel: 'claude',
        model: 'claude-sonnet-5-5'
      })
    )

    const bubble = chat.messages.filter((m) => m.role === 'agent').at(-1)!
    expect(bubble.streaming).toBe(true)
    expect(bubble.agentLabel).toBe('Sonnet 5.5')
    expect(bubble.brand).toBe('claude')
    expect(bubble.agentIcon).toBe('simple-icons:claude')
  })

  it('falls back to the conversation label, never the bare brand, when the model is unknown', () => {
    const convId = 'conv-self-started-unknown'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Fable 5.2', 'simple-icons:claude', 'claude-fable-5-2', 'claude')
    h.emitParserEvent(streamEvent('turn:end', term))

    h.emitParserEvent(streamEvent('turn:start', term, { agentLabel: 'claude', model: 'unknown' }))

    const bubble = chat.messages.filter((m) => m.role === 'agent').at(-1)!
    expect(bubble.agentLabel).toBe('Fable 5.2')
  })

  it('shows the reported id, not the previous model name, when the catalogue does not know it', () => {
    const convId = 'conv-self-started-unlisted'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Fable 5.2', 'simple-icons:claude', 'claude-fable-5-2', 'claude')
    h.emitParserEvent(streamEvent('turn:end', term))

    h.emitParserEvent(
      streamEvent('turn:start', term, { agentLabel: 'claude', model: 'openrouter:vendor/unlisted' })
    )

    const bubble = chat.messages.filter((m) => m.role === 'agent').at(-1)!
    expect(bubble.agentLabel).toBe('vendor/unlisted')
  })

  it('keeps the known model when a self-started turn reports an empty one', () => {
    const convId = 'conv-self-started-empty'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Fable 5.2', 'simple-icons:claude', 'claude-fable-5-2', 'claude')
    h.emitParserEvent(streamEvent('turn:end', term))

    h.emitParserEvent(streamEvent('turn:start', term, { agentLabel: 'claude', model: '' }))

    expect(chat.agentActivity.get(convId)?.model).toBe('claude-fable-5-2')
    const bubble = chat.messages.filter((m) => m.role === 'agent').at(-1)!
    expect(bubble.agentLabel).toBe('Fable 5.2')
  })

  // The conversation's model keys its Agents-panel run, so a filler that names no
  // model must not replace it.
  it.each(['unknown', '<synthetic>', 'inherit', 'MODEL_PLACEHOLDER_M318'])(
    'keeps the known model when a self-started turn reports %s',
    (model) => {
      const convId = `conv-self-started-${model}`
      const term = streamTerminal(convId)
      chat.currentConversationId = convId
      chat.startAgentMessage(term, 'Fable 5.2', 'simple-icons:claude', 'claude-fable-5-2', 'claude')
      h.emitParserEvent(streamEvent('turn:end', term))

      h.emitParserEvent(streamEvent('turn:start', term, { agentLabel: 'claude', model }))

      expect(chat.agentActivity.get(convId)?.model).toBe('claude-fable-5-2')
      const bubble = chat.messages.filter((m) => m.role === 'agent').at(-1)!
      expect(bubble.streaming).toBe(true)
      expect(bubble.agentLabel).toBe('Fable 5.2')
    }
  )

  // A fallback reply renames the bubble only. The conversation's model stays the
  // one that was sent: it keys the Agents-panel run and its cost.
  it('keeps the sent model as the conversation model when a fallback model replies', () => {
    const convId = 'conv-fallback-activity'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Sonnet 5.5', 'simple-icons:claude', 'claude-sonnet-5-5', 'claude')

    h.emitParserEvent(streamEvent('turn:start', term, { model: 'claude-opus-5-5' }))

    expect(chat.agentActivity.get(convId)).toMatchObject({
      model: 'claude-sonnet-5-5',
      agentLabel: 'Sonnet 5.5'
    })

    // The bubble that continues after a permission decision keeps the replying model's name.
    chat.recordPermissionDecision(convId, 'Approved')
    const bubble = chat.messages.filter((m) => m.role === 'agent').at(-1)!
    expect(bubble.streaming).toBe(true)
    expect(bubble.agentLabel).toBe('Opus 5.5')
    expect(chat.agentActivity.get(convId)?.model).toBe('claude-sonnet-5-5')
  })

  it('keeps a user-sent bubble label when the stream reports the same model', () => {
    const convId = 'conv-same-model'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const id = chat.startAgentMessage(
      term,
      'Sonnet 5.5',
      'simple-icons:claude',
      'claude-sonnet-5-5',
      'claude'
    )

    h.emitParserEvent(streamEvent('turn:start', term, { model: 'claude-sonnet-5-5' }))

    expect(chat.messages.find((m) => m.id === id)!.agentLabel).toBe('Sonnet 5.5')
  })

  it('relabels a user-sent bubble when the stream reports a different known model', () => {
    const convId = 'conv-other-model'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const id = chat.startAgentMessage(
      term,
      'Sonnet 5.5',
      'simple-icons:claude',
      'claude-sonnet-5-5',
      'claude'
    )

    h.emitParserEvent(streamEvent('turn:start', term, { model: 'claude-opus-5-5' }))

    expect(chat.messages.find((m) => m.id === id)!.agentLabel).toBe('Opus 5.5')
  })

  it('leaves the label alone when the reported model is unknown', () => {
    const convId = 'conv-unknown-model'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    const id = chat.startAgentMessage(
      term,
      'Sonnet 5.5',
      'simple-icons:claude',
      'claude-sonnet-5-5',
      'claude'
    )

    h.emitParserEvent(streamEvent('turn:start', term, { model: 'unknown' }))

    expect(chat.messages.find((m) => m.id === id)!.agentLabel).toBe('Sonnet 5.5')
  })

  it('keeps the brand on the bubble that continues after a permission decision', () => {
    const convId = 'conv-permission'
    const term = streamTerminal(convId)
    chat.currentConversationId = convId
    chat.startAgentMessage(term, 'Sonnet 5.5', 'simple-icons:claude', 'claude-sonnet-5-5', 'claude')

    chat.recordPermissionDecision(convId, 'Approved')

    const bubble = chat.messages.filter((m) => m.role === 'agent').at(-1)!
    expect(bubble.streaming).toBe(true)
    expect(bubble.brand).toBe('claude')
  })
})
