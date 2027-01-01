import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import Chat from '@renderer/components/panels/chat/Chat.vue'
import ChatPermissionPrompt from '@renderer/components/chat/ChatPermissionPrompt.vue'
import ChatQueueBar from '@renderer/components/chat/ChatQueueBar.vue'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { useChatStore } from '@renderer/stores/chat'
import { useContextCardsStore } from '@renderer/stores/contextCards'
import { useProjectGitStore } from '@renderer/stores/projectGit'
import { useSettingsStore } from '@renderer/stores/settings'
import { mountInApp, press, settle, stubWindowApi } from '@renderer/__tests__/mount'

// Whether this chat's agent can compact on request: reactive, so the
// typeahead's built-in `/compact` row follows it.
const canCompact = ref(false)
vi.mock('@renderer/composables/useChatSend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/composables/useChatSend')>()),
  compactUnsupportedReason: () => (canCompact.value ? null : 'unsupported')
}))

// Stands in for the squad check a send waits on; null runs the real one.
const squadIntercept = vi.hoisted(() => ({ run: null as (() => Promise<boolean>) | null }))
vi.mock('@renderer/composables/useSquadThreads', async (importOriginal) => {
  const real = await importOriginal<typeof import('@renderer/composables/useSquadThreads')>()
  return {
    ...real,
    useSquadThreads: () => {
      const threads = real.useSquadThreads()
      return {
        ...threads,
        intercept: (...args: Parameters<typeof threads.intercept>) =>
          squadIntercept.run ? squadIntercept.run() : threads.intercept(...args)
      }
    }
  }
})

// The chat panel's own a11y surface: a named composer, named buttons, a polite live region that
// speaks turn boundaries, and a slash-command typeahead driven from the composer's keyboard. The
// thread, sidebar and agent bar are stubbed: they have their own tests.

const CONV = 'conv-1'
const SLASH = [
  { name: 'review', description: 'Review the diff', source: 'builtin' },
  { name: 'release', description: 'Cut a release', source: 'builtin' }
]

describe('Chat', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [],
      squadAsks: async () => [],
      chatGetMessages: async () => ({ messages: [], hasMore: false }),
      chatGetConversation: async () => null,
      chatListSubagentRuns: async () => [],
      listSlashCommands: async () => SLASH
    })
  })
  afterEach(() => {
    canCompact.value = false
    squadIntercept.run = null
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountChat(conversationId: string | null = CONV): Promise<HTMLTextAreaElement> {
    ;({ wrapper } = mountInApp(Chat, {
      props: { conversationId },
      global: {
        stubs: {
          ChatSidebar: true,
          ChatMessageList: true,
          // The composer's own controls (attach, send) ride in the bar's slots.
          AgentSelectorBar: {
            template: '<div><slot name="leading" /><slot name="actions" /></div>'
          },
          AttachPicker: true,
          ChatUsageHUD: true,
          ChatChangesCard: true,
          HubChatWelcome: true
        }
      }
    }))
    await settle(5)
    return document.querySelector<HTMLTextAreaElement>('textarea')!
  }

  async function type(el: HTMLTextAreaElement, value: string): Promise<void> {
    el.focus()
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()
  }

  const status = (): HTMLElement => document.querySelector('[role="status"]')!

  it('mounts with a named composer and only named buttons', async () => {
    const composer = await mountChat()
    expect(composer).not.toBeNull()
    expect(composer.getAttribute('aria-label')).toBe('Message')
    for (const button of document.querySelectorAll('button')) {
      const name = button.getAttribute('aria-label') ?? button.textContent?.trim()
      expect(name, button.outerHTML).toBeTruthy()
    }
  })

  it('keeps Send disabled until there is something to send', async () => {
    const composer = await mountChat()
    const send = (): HTMLButtonElement =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
    expect(send().disabled).toBe(true)
    await type(composer, 'hello')
    expect(send().disabled).toBe(false)
  })

  it('releases the queue of the chat a message was pushed in, not of the chat shown since', async () => {
    let release = (): void => {}
    window.api.gitHeadSha = vi.fn(() => new Promise<string>((r) => (release = () => r('abc'))))
    await mountChat(null)
    const chat = useChatStore()
    chat.currentConversationId = CONV
    chat.enqueueMessage(CONV, {
      id: 'q1',
      text: 'next',
      agentPrompt: 'next',
      displayContent: 'next',
      queuedAt: '2026-12-28T00:00:00Z'
    })
    await settle()
    wrapper.findComponent(ChatQueueBar).vm.$emit('push', 'q1')
    await settle()

    chat.currentConversationId = 'conv-2'
    await settle()
    release()
    await settle(5)

    expect(chat.beginQueueDispatch(CONV)).toBe(true)
  })

  it('sends into the chat it was typed in when another is picked during the squad check', async () => {
    let release = (): void => {}
    squadIntercept.run = () => new Promise((resolve) => (release = () => resolve(false)))
    const composer = await mountChat(null)
    const chat = useChatStore()
    chat.currentConversationId = CONV
    await settle()
    await type(composer, 'for the first chat')
    document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click()
    await settle(3)

    chat.currentConversationId = 'conv-2'
    await settle()
    release()
    await settle(5)

    expect(chat.getMessagesFor('conv-2')).toEqual([])
    expect(chat.getMessagesFor(CONV).map((m) => m.content)).toContain('for the first chat')
  })

  it('puts the text back in the composer when the squad hand-off fails', async () => {
    squadIntercept.run = async () => {
      throw new Error('no thread')
    }
    const composer = await mountChat()
    await type(composer, '!orin check the build')
    document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click()
    await settle(5)
    expect(composer.value).toBe('!orin check the build')
  })

  it('sends a card answer without touching the half-typed draft', async () => {
    const composer = await mountChat()
    const chat = useChatStore()
    await type(composer, 'half a mess')

    wrapper.findComponent(ChatPermissionPrompt).vm.$emit('resume', 'Answers to your questions')
    await settle(5)

    const sent = chat.getMessagesFor(CONV).filter((m) => m.role === 'user')
    expect(sent.map((m) => m.content)).toEqual(['Answers to your questions'])
    expect(composer.value).toBe('half a mess')
  })

  it('leaves the pinned cards with the draft when a card is answered', async () => {
    const composer = await mountChat()
    await type(composer, 'half a mess')
    const pins = useContextCardsStore()
    pins.add(
      {
        id: 'p1',
        type: 'pasted-text',
        title: 'Pin',
        summary: '',
        content: 'pinned text',
        source: { panelId: 'chat', metadata: {} },
        pinned: true,
        createdAt: 0
      },
      CONV
    )

    wrapper.findComponent(ChatPermissionPrompt).vm.$emit('resume', 'Answers to your questions')
    await settle(5)

    expect(pins.serialize(undefined, CONV)).toContain('pinned text')
  })

  it('keeps the draft when a button runs a local command', async () => {
    const composer = await mountChat()
    await type(composer, 'half a mess')
    wrapper.findComponent(ChatPermissionPrompt).vm.$emit('resume', '/rename New name')
    await settle(5)
    expect(composer.value).toBe('half a mess')
  })

  it('adds a card answer that cannot be sent yet to the draft', async () => {
    const composer = await mountChat()
    const chat = useChatStore()
    await type(composer, 'half a mess')
    // Chats must be isolated, and this project can't isolate one.
    useSettingsStore()._data['chat.allowFafo'] = false
    useProjectGitStore().isRepo = false

    wrapper.findComponent(ChatPermissionPrompt).vm.$emit('resume', 'Answers to your questions')
    await settle()

    expect(chat.getMessagesFor(CONV)).toEqual([])
    expect(composer.value).toBe('half a mess\n\nAnswers to your questions')
  })

  it('keeps a card answer that reached no session in the composer', async () => {
    const composer = await mountChat()
    wrapper.findComponent(ChatPermissionPrompt).vm.$emit('lost', 'Answers to your questions')
    await settle()
    expect(composer.value).toBe('Answers to your questions')
  })

  it('announces turn starts and ends in a polite status region', async () => {
    await mountChat()
    expect(status().textContent).toBe('')
    const chat = useChatStore()
    chat.ensureConvState(CONV).streamingTurnTerminalId = 'term-1'
    await settle()
    expect(status().textContent).toBe('Agent is responding')
    chat.ensureConvState(CONV).streamingTurnTerminalId = null
    await settle()
    expect(status().textContent).toBe('Agent finished responding')
  })

  it('drives the slash-command typeahead from the keyboard', async () => {
    const composer = await mountChat()
    const chat = useChatStore()
    chat.slashCommands = SLASH
    const items = (): HTMLButtonElement[] =>
      [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) =>
        b.textContent?.trim().startsWith('/')
      )

    await type(composer, '/re')
    // Built-ins come first: /clear ("f-re-sh"), /effort ("re-asoning"), and /rename match alongside /review and /release.
    expect(items().map((b) => b.querySelector('.font-medium')?.textContent)).toEqual([
      '/clear',
      '/effort',
      '/rename',
      '/review',
      '/release'
    ])

    // Arrow keys move the highlight; Enter picks it into the composer.
    press('ArrowDown', {}, composer)
    press('ArrowDown', {}, composer)
    press('ArrowDown', {}, composer)
    press('ArrowDown', {}, composer)
    press('Enter', {}, composer)
    await settle()
    expect(composer.value).toBe('/release ')
    expect(items()).toHaveLength(0)
    expect(document.activeElement).toBe(composer)
  })

  it("lists /compact where the chat's agent can compact on request", async () => {
    const composer = await mountChat()
    canCompact.value = true
    await type(composer, '/comp')
    expect(document.body.textContent).toContain('/compact')
    expect(document.body.textContent).toContain('[focus]')

    canCompact.value = false
    await type(composer, '/compa')
    expect(document.body.textContent).not.toContain('/compact')
  })

  it('always lists /clear', async () => {
    const composer = await mountChat()
    await type(composer, '/cle')
    expect(document.body.textContent).toContain('/clear')
    expect(document.body.textContent).toContain('Start a fresh chat here')
  })

  it('closes the slash-command typeahead on Escape without leaving the composer', async () => {
    const composer = await mountChat()
    useChatStore().slashCommands = SLASH
    await type(composer, '/')
    expect(document.body.textContent).toContain('/review')
    press('Escape', {}, composer)
    await settle()
    expect(document.body.textContent).not.toContain('/review')
    expect(document.activeElement).toBe(composer)
  })

  it('handles Kleron built-ins /model, /effort, and /rename in the composer', async () => {
    const composer = await mountChat()
    const chat = useChatStore()
    chat.setComposerAgent(CONV, {
      id: 'claude-sonnet',
      brand: 'claude',
      label: 'Claude Sonnet',
      model: 'claude-sonnet-5-5',
      supportsEffort: true
    } as never)
    await settle()

    // `/model` opens Kleron's agent picker for this conversation (first Enter picks from menu, second submits).
    const beforeNonce = chat.agentPickerRequest.nonce
    await type(composer, '/model ')
    const send = (): HTMLButtonElement =>
      document.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!
    send().click()
    await settle()
    expect(chat.agentPickerRequest).toEqual({ key: CONV, nonce: beforeNonce + 1 })
    expect(composer.value).toBe('')

    await type(composer, '/effort high')
    send().click()
    await settle()
    expect(chat.effortFor(CONV)).toBe('high')
    expect(composer.value).toBe('')

    const renameSpy = vi.spyOn(chat, 'renameConversation').mockResolvedValue()
    await type(composer, '/rename Fix slash menu')
    send().click()
    await settle()
    expect(renameSpy).toHaveBeenCalledWith(CONV, 'Fix slash menu')
    expect(composer.value).toBe('')
  })

  it('centers the opaque Hub composer inside Calm Pulse when empty and switches to the frosted reading column once messages exist', async () => {
    const HubChatHost = defineComponent({
      name: 'HubChatHost',
      setup() {
        provideChatEmbed({ embedded: true, hideFamiliarAvatars: true })
        return () => h(Chat, { conversationId: CONV })
      }
    })

    ;({ wrapper } = mountInApp(HubChatHost, {
      global: {
        stubs: {
          ChatSidebar: true,
          ChatMessageList: true,
          AgentSelectorBar: {
            template: '<div><slot name="leading" /><slot name="actions" /></div>'
          },
          AttachPicker: true,
          ChatUsageHUD: true,
          ChatChangesCard: true
        }
      }
    }))
    await settle(5)

    // Empty Hub chat: composer sits inline inside Calm Pulse hero with opaque surface & Hub placeholder.
    const hero = wrapper.find('[data-calm-pulse-hero]')
    expect(hero.exists()).toBe(true)
    const inlineComposer = hero.find('[data-calm-pulse-composer] form[data-slot="root"]')
    expect(inlineComposer.exists()).toBe(true)
    expect(inlineComposer.classes()).toContain('bg-default')
    expect(inlineComposer.classes()).not.toContain('border-accented')
    expect(hero.text()).not.toContain('Drop items or files here to add context')
    // ContextCardStrip must render nothing (no stray "0" badge or auto-dismiss button) when empty in Calm Pulse.
    expect(
      hero.find('[data-calm-pulse-composer] [aria-label="Toggle auto-dismiss on send"]').exists()
    ).toBe(false)
    expect(hero.find('[data-calm-pulse-composer]').text()).not.toMatch(/\b0\b/)
    expect(hero.find('textarea').attributes('placeholder')).toBe(
      'Ask across spaces, start a project, or message a Familiar…'
    )
    expect(wrapper.find('[data-hub-reading-column]').exists()).toBe(false)

    // Once messages exist: Calm Pulse yields to the frosted max-w-5xl reading column and bottom composer.
    const chat = useChatStore()
    chat.ensureConvState(CONV).messages = [
      { id: 'm1', role: 'user', content: 'Check live spaces', timestamp: Date.now() } as never
    ]
    await settle(5)

    expect(wrapper.find('[data-calm-pulse-hero]').exists()).toBe(false)
    const scrim = wrapper.find('[data-hub-reading-scrim]')
    expect(scrim.exists()).toBe(true)
    expect(scrim.classes()).toContain('hub-reading-scrim')
    expect(scrim.classes()).toContain('max-w-5xl')
    const readingCol = wrapper.find('[data-hub-reading-column]')
    expect(readingCol.exists()).toBe(true)
    expect(readingCol.classes()).toContain('max-w-5xl')
    const dockedComposer = wrapper.find('form[data-slot="root"]')
    expect(dockedComposer.exists()).toBe(true)
    expect(dockedComposer.classes()).toContain('bg-default')
  })
})
