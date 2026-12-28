import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import type { ConversationSummary } from '@shared/chatDb'
import type { ContextCard } from '@shared/contextCards'

const summaries = new Map<string, Partial<ConversationSummary>>()
const messages = new Map<
  string,
  Array<{ id: string; role: string; content: string; streaming?: boolean }>
>()
const hubIds = new Set<string>()
const settings: Record<string, unknown> = { 'chat.showSpinOffActions': true }

const chatStore = {
  summaryOf: (id: string | null) => (id ? summaries.get(id) : undefined),
  inHub: (id: string | null) => !!id && hubIds.has(id),
  agentConfigFor: vi.fn(() => ({ id: 'claude-opus', name: 'Claude' })),
  effortFor: vi.fn(() => 'high'),
  cwdFor: vi.fn(() => '/repo'),
  getMessagesFor: (id: string | null) => (id ? (messages.get(id) ?? []) : []),
  createConversation: vi.fn(async () => 'child-1'),
  setComposerAgent: vi.fn(),
  setComposerEffort: vi.fn(),
  requestComposerFocus: vi.fn(),
  requestRevealMessage: vi.fn()
}
const layoutStore = {
  openConversationPanel: vi.fn(async () => 'chat:x'),
  openConversationInGroup: vi.fn(async () => 'chat:x')
}
const contextCards = { add: vi.fn<(card: ContextCard, tray?: string | null) => void>() }
const toast = { add: vi.fn() }
let selection: {
  isCollapsed: boolean
  toString: () => string
  anchorNode: {
    nodeType: number
    parentElement: { closest: () => { getAttribute: () => string } }
  }
} | null = null
const notifyError = vi.fn()

vi.mock('@renderer/stores/chat', () => ({ useChatStore: () => chatStore }))
vi.mock('@renderer/stores/layout', () => ({ useLayoutStore: () => layoutStore }))
vi.mock('@renderer/stores/contextCards', () => ({ useContextCardsStore: () => contextCards }))
vi.mock('@renderer/stores/settings', () => ({
  useSettingsStore: () => ({ get: (key: string) => settings[key] })
}))
vi.mock('@renderer/utils/notifyError', () => ({ notifyError: (o: unknown) => notifyError(o) }))

const { useChatSpinOff } = await import('../useChatSpinOff')

describe('useChatSpinOff (WS65-3)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // The config restores globals after each test, so stub them per test.
    vi.stubGlobal('useToast', () => toast)
    selection = null
    vi.stubGlobal('window', { ...window, getSelection: () => selection })
    summaries.clear()
    messages.clear()
    hubIds.clear()
    settings['chat.showSpinOffActions'] = true
    summaries.set('parent', { id: 'parent', title: 'Fix the build', groupId: null })
  })

  it('creates a linked child, pins the excerpt, opens it and focuses its composer', async () => {
    await useChatSpinOff().spinOff({
      conversationId: 'parent',
      messageId: 'm1',
      kind: 'error',
      text: '  TypeError: x is undefined  ',
      label: 'Bash'
    })

    expect(chatStore.createConversation).toHaveBeenCalledWith('Error: Bash · Fix the build', {
      agentId: 'claude-opus',
      cwd: '/repo',
      groupId: null,
      handoffFromId: 'parent',
      spinOffSource: {
        sourceConversationId: 'parent',
        sourceMessageId: 'm1',
        elementKind: 'error',
        excerpt: 'TypeError: x is undefined',
        label: 'Bash'
      }
    })
    expect(chatStore.setComposerEffort).toHaveBeenCalledWith('child-1', 'high')
    const [card, tray] = contextCards.add.mock.calls[0]
    expect(tray).toBe('child-1')
    expect(card.type).toBe('chat-excerpt')
    expect(card.content).toContain('TypeError: x is undefined')
    expect(card.content).toContain('kleron_chat_peek')
    expect(layoutStore.openConversationPanel).toHaveBeenCalledWith('child-1')
    expect(layoutStore.openConversationInGroup).not.toHaveBeenCalled()
    expect(chatStore.requestComposerFocus).toHaveBeenCalledWith('child-1')
  })

  it("joins and co-docks with the parent's Chat Group", async () => {
    summaries.set('parent', { id: 'parent', title: 'P', groupId: 'g1' })
    await useChatSpinOff().spinOff({
      conversationId: 'parent',
      messageId: 'm1',
      kind: 'code-block',
      text: 'npm test'
    })
    expect(chatStore.createConversation).toHaveBeenCalledWith(
      'Code · P',
      expect.objectContaining({ groupId: 'g1' })
    )
    expect(layoutStore.openConversationInGroup).toHaveBeenCalledWith('child-1', 'g1')
  })

  it('reports a failed create and stops', async () => {
    chatStore.createConversation.mockRejectedValueOnce(new Error('disk full'))
    await useChatSpinOff().spinOff({
      conversationId: 'parent',
      messageId: 'm1',
      kind: 'assistant-block',
      text: 'hello'
    })
    expect(notifyError).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Couldn't start a side chat" })
    )
    expect(contextCards.add).not.toHaveBeenCalled()
    expect(layoutStore.openConversationPanel).not.toHaveBeenCalled()
  })

  it('is offered only in space chats with the setting on', () => {
    const { canSpinOff } = useChatSpinOff()
    expect(canSpinOff(computed(() => 'parent')).value).toBe(true)
    expect(canSpinOff(computed(() => null)).value).toBe(false)
    expect(canSpinOff(computed(() => 'unknown')).value).toBe(false)
    hubIds.add('parent')
    expect(canSpinOff(computed(() => 'parent')).value).toBe(false)
    hubIds.clear()
    settings['chat.showSpinOffActions'] = false
    expect(useChatSpinOff().canSpinOff(computed(() => 'parent')).value).toBe(false)
  })

  it('palette spin-off takes the latest finished reply, or says there is none', async () => {
    const spin = useChatSpinOff()
    messages.set('parent', [{ id: 'u1', role: 'user', content: 'hi' }])
    await spin.spinOffFromChat('parent')
    expect(chatStore.createConversation).not.toHaveBeenCalled()
    expect(toast.add).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Nothing to spin off yet' })
    )

    messages.set('parent', [
      { id: 'a1', role: 'agent', content: 'first answer' },
      { id: 'a2', role: 'agent', content: 'still typing', streaming: true }
    ])
    await spin.spinOffFromChat('parent')
    expect(chatStore.createConversation).toHaveBeenCalledWith(
      'Reply · Fix the build',
      expect.objectContaining({
        spinOffSource: expect.objectContaining({ sourceMessageId: 'a1', excerpt: 'first answer' })
      })
    )
  })

  it('palette spin-off prefers text selected inside a reply', async () => {
    messages.set('parent', [{ id: 'a1', role: 'agent', content: 'alpha beta gamma' }])
    // The selection sits in a text node inside the reply's `[data-message-id]` root.
    const reply = { getAttribute: () => 'a1' }
    selection = {
      isCollapsed: false,
      toString: () => ' beta ',
      anchorNode: { nodeType: 3, parentElement: { closest: () => reply } }
    }

    await useChatSpinOff().spinOffFromChat('parent')
    expect(chatStore.createConversation).toHaveBeenCalledWith(
      'Reply · Fix the build',
      expect.objectContaining({
        spinOffSource: expect.objectContaining({ sourceMessageId: 'a1', excerpt: 'beta' })
      })
    )
  })

  it('describes the parent for the From chip, including a deleted one', () => {
    const { parentOf } = useChatSpinOff()
    const source = {
      sourceConversationId: 'parent',
      sourceMessageId: 'm1',
      elementKind: 'error' as const,
      excerpt: 'x'
    }
    expect(parentOf({ id: 'c' } as ConversationSummary)).toBeNull()
    expect(
      parentOf({ id: 'c', handoffFromId: 'parent', spinOffSource: source } as ConversationSummary)
    ).toEqual({ id: 'parent', title: 'Fix the build', messageId: 'm1', deleted: false })
    // The FK cleared handoffFromId: the parent is gone, the source keeps its id.
    expect(
      parentOf({ id: 'c', handoffFromId: null, spinOffSource: source } as ConversationSummary)
    ).toMatchObject({ id: 'parent', deleted: true })
  })

  it('opens the parent at the source message', async () => {
    await useChatSpinOff().openParent({ id: 'parent', messageId: 'm1' })
    expect(chatStore.requestRevealMessage).toHaveBeenCalledWith('parent', 'm1')
    expect(layoutStore.openConversationPanel).toHaveBeenCalledWith('parent')
  })
})
