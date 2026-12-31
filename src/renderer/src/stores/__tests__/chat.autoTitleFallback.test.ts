import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { ConversationSummary } from '@shared/chatDb'
import { setupHarness, type ApiMock } from './_harness'
import { useChatStore } from '../chat'
import { useSettingsStore } from '../settings'
import { titleFromReplyText } from '../chat/autoTitle'

// Without an Ollama title: a pin-only chat is named by its provider's cheapest
// model, and an image-only chat by its first reply's opening line.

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

const PASTE = { type: 'context', title: 'Spec' }
const IMAGE = { type: 'image', dataUri: 'data:image/png;base64,AAAA', mediaType: 'image/png' }
const PINNED = '[Context: 1 item pinned]\n\n--- pasted text: Spec ---\nbody'

let h: ApiMock

beforeEach(async () => {
  h = setupHarness()
  await useSettingsStore().set('ollama.enabled', true)
})

/** A chat whose one user message carries `parts` and, unless given, no text of the user's own. */
function chatWith(
  content: string,
  parts: unknown[],
  displayContent = ''
): { chat: ReturnType<typeof useChatStore>; id: string } {
  const chat = useChatStore()
  chat.conversations.push(conversation('c1', { title: 'New conversation' }))
  chat.addMessageTo('c1', {
    id: 'u1',
    role: 'user',
    content,
    displayContent,
    timestamp: new Date().toISOString(),
    ...(parts.length && { parts })
  } as never)
  return { chat, id: 'c1' }
}

const updates = (): number => (h.api.chatUpdateConversation as Mock).mock.calls.length

describe('titleFromReplyText', () => {
  it('takes the first heading', () => {
    expect(titleFromReplyText('\n## Plan for the parser\nMore text')).toBe('Plan for the parser')
  })
  it('cuts at the first sentence', () => {
    expect(titleFromReplyText('I fixed the bug. Then I ran tests.')).toBe('I fixed the bug.')
  })
  it('skips code fences to the first prose line', () => {
    expect(titleFromReplyText('```json\n{"a":1}\n```\nThe cap stopped the burn early.')).toBe(
      'The cap stopped the burn early.'
    )
  })
  it('returns empty when there is no prose', () => {
    expect(titleFromReplyText('```json\n{"a":1}\n```\n')).toBe('')
  })
})

describe('provider title', () => {
  it("asks the brand's cheapest model when the user only pinned context", async () => {
    const { chat, id } = chatWith(PINNED, [PASTE])
    ;(h.api.chatTitleFromModel as Mock).mockResolvedValue('Parser plan')
    await chat.maybeAutoTitle(id, 'Spec', 'codex')
    expect(h.api.chatTitleFromModel).toHaveBeenCalledWith({
      brand: 'codex',
      text: expect.stringContaining('--- pasted text: Spec ---')
    })
    expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('c1', {
      title: 'Parser plan',
      onlyIfNotManual: true
    })
  })
  it('is skipped when the user typed the message', async () => {
    const { chat, id } = chatWith(PINNED + '\n\nfix it', [PASTE], 'fix it')
    await chat.maybeAutoTitle(id, 'fix it', 'claude')
    expect(h.api.chatTitleFromModel).not.toHaveBeenCalled()
  })
  it('is skipped when Ollama named the chat', async () => {
    const { chat, id } = chatWith(PINNED, [PASTE])
    ;(h.api.ollamaGenerate as Mock).mockResolvedValue({ ok: true, result: 'Runtime spec' })
    await chat.maybeAutoTitle(id, 'Spec', 'claude')
    expect(h.api.chatTitleFromModel).not.toHaveBeenCalled()
  })
  it('is skipped when the setting is off', async () => {
    const { chat, id } = chatWith(PINNED, [PASTE])
    await useSettingsStore().set('chat.autoTitleRemote', false)
    await chat.maybeAutoTitle(id, 'Spec', 'claude')
    expect(h.api.chatTitleFromModel).not.toHaveBeenCalled()
  })
  it("reads the brand from the chat's session when the caller has none; none is Claude", async () => {
    const { chat, id } = chatWith(PINNED, [PASTE])
    await chat.maybeAutoTitle(id, 'Spec')
    expect(h.api.chatTitleFromModel).toHaveBeenCalledWith({
      brand: 'claude',
      text: expect.any(String)
    })
  })
  it('does not let a reply name a text chat', async () => {
    const { chat, id } = chatWith(PINNED, [PASTE])
    await chat.maybeAutoTitle(id, 'Spec', 'claude')
    const before = updates()
    await chat.titleFromReply(id, '## Parser rewrite plan\nDetails')
    expect(updates()).toBe(before)
  })
})

describe('image-only chat', () => {
  it('sends its image to the Ollama title model, and never to the text-only provider call', async () => {
    const { chat, id } = chatWith('', [IMAGE])
    await chat.maybeAutoTitle(id, 'image.png', 'claude')
    expect(h.api.ollamaGenerate).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      undefined,
      ['AAAA']
    )
    expect(h.api.chatTitleFromModel).not.toHaveBeenCalled()
  })
  it('takes its first reply when no model named it', async () => {
    const { chat, id } = chatWith('', [IMAGE])
    await chat.maybeAutoTitle(id, 'image.png', 'claude')
    await chat.titleFromReply(id, '## Parser rewrite plan\nDetails')
    expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('c1', {
      title: 'Parser rewrite plan',
      onlyIfNotManual: true
    })
  })
  it('holds a reply that lands first until the model attempt ends, then uses it', async () => {
    const { chat, id } = chatWith('', [IMAGE])
    let fail: (res: unknown) => void = () => {}
    ;(h.api.ollamaGenerate as Mock).mockReturnValue(new Promise((resolve) => (fail = resolve)))
    const titling = chat.maybeAutoTitle(id, 'image.png', 'claude')
    const replying = chat.titleFromReply(id, '## Parser rewrite plan\nDetails')
    await vi.waitFor(() => expect(h.api.ollamaGenerate).toHaveBeenCalled())
    expect(h.api.chatUpdateConversation).not.toHaveBeenCalledWith('c1', {
      title: 'Parser rewrite plan',
      onlyIfNotManual: true
    })
    fail({ ok: false, error: { type: 'NOT_READY', message: 'down' } })
    await Promise.all([titling, replying])
    expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('c1', {
      title: 'Parser rewrite plan',
      onlyIfNotManual: true
    })
  })
  it('keeps the model title over a reply that lands first', async () => {
    const { chat, id } = chatWith('', [IMAGE])
    let answer: (res: unknown) => void = () => {}
    ;(h.api.ollamaGenerate as Mock).mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const titling = chat.maybeAutoTitle(id, 'image.png', 'claude')
    const replying = chat.titleFromReply(id, '## Parser rewrite plan\nDetails')
    await vi.waitFor(() => expect(h.api.ollamaGenerate).toHaveBeenCalled())
    answer({ ok: true, result: 'Steam friend notification' })
    await Promise.all([titling, replying])
    expect(h.api.chatUpdateConversation).toHaveBeenLastCalledWith('c1', {
      title: 'Steam friend notification',
      onlyIfNotManual: true
    })
  })
  it('leaves the title to an agent that names the chat itself', async () => {
    const { chat, id } = chatWith('', [IMAGE])
    await chat.maybeAutoTitle(id, 'image.png', 'claude')
    await chat.applyAgentTitle('stream:c1', 'Agent title')
    const before = updates()
    await chat.titleFromReply(id, '## Parser rewrite plan\nDetails')
    expect(updates()).toBe(before)
  })
})
