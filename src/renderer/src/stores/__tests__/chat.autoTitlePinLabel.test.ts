import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import type { ConversationSummary } from '@shared/chatDb'
import { notifyError } from '@renderer/utils/notifyError'

vi.mock('@renderer/utils/notifyError', () => ({
  notifyError: vi.fn(),
  copyCommandAction: (command: string) => ({ label: 'Copy command', command })
}))

// A chat whose first message is only pinned context is named from the send
// path's label, not from the "[Context: N items pinned]" prompt it carries.

function conversation(id: string, extra: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id,
    title: 'First prompt',
    pinned: false,
    createdAt: 0,
    updatedAt: 0,
    titleManuallySet: false,
    ...extra
  } as ConversationSummary
}

describe('auto-title first pass', () => {
  let h: ApiMock

  beforeEach(() => {
    h = setupHarness()
  })

  async function pinOnlyChat(): Promise<{ chat: ReturnType<typeof useChatStore>; id: string }> {
    const chat = useChatStore()
    chat.conversations.push(conversation('c1', { title: 'New conversation' }))
    chat.addMessageTo('c1', {
      id: 'u1',
      role: 'user',
      content:
        '[Context: 1 item pinned]\n\n--- pasted text: Spec ---\nIntent: reference this\nbody',
      displayContent: '',
      timestamp: new Date().toISOString()
    } as never)
    return { chat, id: 'c1' }
  }

  it('uses the send label for a pin-only message', async () => {
    const { chat, id } = await pinOnlyChat()
    await chat.maybeAutoTitle(id, 'reference this')
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith(id, {
      title: 'reference this',
      onlyIfNotManual: true
    })
  })

  it('falls back to the prompt without a label', async () => {
    const { chat, id } = await pinOnlyChat()
    await chat.maybeAutoTitle(id)
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith('c1', {
      title: expect.stringMatching(/^\[Context: 1 item pinned\]/),
      onlyIfNotManual: true
    })
  })

  it('ignores a blank label', async () => {
    const { chat, id } = await pinOnlyChat()
    await chat.maybeAutoTitle(id, '   ')
    expect(h.api.chatUpdateConversation).toHaveBeenCalledWith('c1', {
      title: expect.stringMatching(/^\[Context: 1 item pinned\]/),
      onlyIfNotManual: true
    })
  })
})

describe('auto-title Ollama pass', () => {
  let h: ApiMock

  beforeEach(async () => {
    h = setupHarness()
    await useSettingsStore().set('ollama.enabled', true)
    vi.mocked(notifyError).mockClear()
  })

  async function pinOnlyChat(): Promise<{ chat: ReturnType<typeof useChatStore>; id: string }> {
    const chat = useChatStore()
    chat.conversations.push(conversation('c1', { title: 'New conversation' }))
    chat.addMessageTo('c1', {
      id: 'u1',
      role: 'user',
      content:
        '[Context: 1 item pinned]\n\n--- pasted text: Spec ---\nIntent: reference this\nbody',
      displayContent: '',
      timestamp: new Date().toISOString()
    } as never)
    return { chat, id: 'c1' }
  }

  it('sends the paste without the context header', async () => {
    const { chat, id } = await pinOnlyChat()
    ;(h.api.ollamaGenerate as Mock).mockResolvedValue({ ok: true, result: 'Runtime controls spec' })
    await chat.maybeAutoTitle(id, 'Spec')
    const prompt = (h.api.ollamaGenerate as Mock).mock.calls[0]![0] as string
    expect(prompt).not.toContain('[Context:')
    expect(prompt).toContain('--- pasted text: Spec ---')
    expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('c1', {
      title: 'Runtime controls spec',
      onlyIfNotManual: true
    })
  })

  it('ignores a reply that echoes the header', async () => {
    const { chat, id } = await pinOnlyChat()
    ;(h.api.ollamaGenerate as Mock).mockResolvedValue({
      ok: true,
      result: '[Context: 1 item pinned]'
    })
    await chat.maybeAutoTitle(id, 'Spec')
    expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('c1', {
      title: 'Spec',
      onlyIfNotManual: true
    })
  })

  it('sends a pinned image to the title model', async () => {
    const chat = useChatStore()
    chat.conversations.push(conversation('c1', { title: 'New conversation' }))
    chat.addMessageTo('c1', {
      id: 'u1',
      role: 'user',
      content: '',
      displayContent: '',
      timestamp: new Date().toISOString(),
      parts: [{ type: 'image', dataUri: 'data:image/png;base64,AAAA', mediaType: 'image/png' }]
    } as never)
    await chat.maybeAutoTitle('c1', 'image.png')
    expect(h.api.ollamaGenerate).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      undefined,
      ['AAAA']
    )
  })

  it('stays quiet when Ollama is unavailable', async () => {
    const { chat, id } = await pinOnlyChat()
    ;(h.api.ollamaGenerate as Mock).mockResolvedValue({
      ok: false,
      error: { type: 'NOT_READY', message: 'down' }
    })
    await chat.maybeAutoTitle(id, 'Spec')
    expect(vi.mocked(notifyError)).not.toHaveBeenCalled()
  })

  it('says once, with the pull command, when Ollama has no model to name chats', async () => {
    const { chat, id } = await pinOnlyChat()
    ;(h.api.ollamaGenerate as Mock).mockResolvedValue({
      ok: false,
      error: { type: 'MODEL_NOT_FOUND', message: 'model not found' }
    })
    await chat.maybeAutoTitle(id, 'Spec')
    chat.conversations.push(conversation('c2', { title: 'New conversation' }))
    chat.addMessageTo('c2', {
      id: 'u2',
      role: 'user',
      content: 'second chat',
      timestamp: new Date().toISOString()
    } as never)
    await chat.maybeAutoTitle('c2')
    expect(h.api.ollamaGenerate).toHaveBeenCalledTimes(2)
    expect(vi.mocked(notifyError)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(notifyError).mock.calls[0]![0].description).toContain('gemma3:4b')
  })
})
