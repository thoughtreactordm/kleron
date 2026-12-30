import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setupHarness, streamTerminal } from '@renderer/stores/__tests__/_harness'
import { useChatStore } from '@renderer/stores/chat'

// The palette's "Stop turn" is the same user Stop as the button: it hands the
// prompt back to the composer and marks the cancelled turn.

const actions = new Map<string, () => void>()
vi.mock('../../useCommandRegistry', () => ({
  useCommandRegistry: () => ({
    registerAction: (id: string, fn: () => void) => actions.set(id, fn)
  })
}))
// The real layout store (the chat store reads it too) with a chat panel focused.
vi.mock('@renderer/stores/layout', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/stores/layout')>()
  return {
    ...actual,
    useLayoutStore: () =>
      new Proxy(actual.useLayoutStore(), {
        get: (target, key) => (key === 'activePanelIsChat' ? true : Reflect.get(target, key))
      })
  }
})
vi.mock('@renderer/stores/backgroundTasks', () => ({ useBackgroundTasksStore: () => ({}) }))
const retryLastMessage = vi.hoisted(() => vi.fn(async () => {}))
vi.mock('../../useChatRetry', () => ({ useFocusedChatRetry: () => ({ retryLastMessage }) }))
vi.mock('../../useSpeech', () => ({ useSpeech: () => ({}), speakableText: (t: string) => t }))
vi.mock('../../useSpeechToText', () => ({ useSpeechToText: () => ({}) }))
vi.mock('../../useClearRunHistory', () => ({ useClearRunHistory: () => ({}) }))
vi.mock('../../useChatDistill', () => ({ useChatDistill: () => ({}) }))
vi.mock('../../useChatHandoff', () => ({ useChatHandoff: () => ({}) }))

import { useAgentCommands } from '../useAgentCommands'

describe('command palette: chat:stop-turn', () => {
  beforeEach(() => {
    actions.clear()
    vi.stubGlobal('useToast', () => ({ add: vi.fn() }))
    setupHarness()
  })

  it('restores the prompt to the composer and marks the cancelled prompt', () => {
    const chat = useChatStore()
    chat.currentConversationId = 'conv-palette'
    chat.addMessageTo('conv-palette', {
      id: 'u1',
      role: 'user',
      content: 'palette prompt',
      timestamp: '2026-11-12T00:00:00Z'
    })
    chat.setLastSubmittedPromptFor(chat.currentConversationId, 'palette prompt')
    chat.startAgentMessage(streamTerminal('conv-palette'), 'Claude')

    useAgentCommands()
    actions.get('chat:stop-turn')!()

    expect(chat.draftFor('conv-palette')).toBe('palette prompt')
    expect(chat.messages.map((m) => m.role)).toEqual(['user', 'system'])
  })
})

describe('command palette: chat:retry-turn', () => {
  const toast = vi.fn()

  beforeEach(() => {
    actions.clear()
    vi.clearAllMocks()
    vi.stubGlobal('useToast', () => ({ add: toast }))
    setupHarness()
    useChatStore().currentConversationId = 'conv-palette'
    useAgentCommands()
  })

  it('retries the chat that has focus', () => {
    actions.get('chat:retry-turn')!()
    expect(retryLastMessage).toHaveBeenCalledTimes(1)
  })

  it('says to stop first while the agent answers', () => {
    useChatStore().startAgentMessage(streamTerminal('conv-palette'), 'Claude')
    actions.get('chat:retry-turn')!()
    expect(retryLastMessage).not.toHaveBeenCalled()
    expect(toast.mock.lastCall![0].description).toContain('Stop it first')
  })
})
