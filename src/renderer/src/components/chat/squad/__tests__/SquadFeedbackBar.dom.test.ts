import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, reactive } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useChatStore } from '@renderer/stores/chat'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { ChatMessage } from '@renderer/types'
import type { SquadRosterEntry } from '@shared/familiar/squadThread'

const deliverSpy = vi.fn(async () => ({
  familiar: 'pip',
  by: 'name' as const,
  threadId: 'thread-pip',
  messageId: 'm-new'
}))

vi.mock('@renderer/composables/useSquadThreads', () => ({
  useSquadThreads: () => ({
    deliver: deliverSpy
  })
}))

import SquadFeedbackBar from '../SquadFeedbackBar.vue'

const CONV_ID = 'thread-pip'

const FAMILIAR: SquadRosterEntry = {
  id: 'pip',
  name: 'Pip',
  avatar: { species: 'fox', color: 'amber' },
  outcome: 'Ship fixes',
  on: true,
  agent: null
}

describe('SquadFeedbackBar reactions and inline Teach flow (WS54-6)', () => {
  let wrapper: VueWrapper
  let persistSpy: ReturnType<typeof vi.fn>
  let msg: ChatMessage

  beforeEach(() => {
    deliverSpy.mockClear()
    persistSpy = vi.fn(async () => {})
    msg = reactive<ChatMessage>({
      id: 'msg-1',
      role: 'agent',
      content: 'Wrapped up the PR.',
      timestamp: '2026-12-09T15:00:00.000Z',
      parts: []
    })
    stubWindowApi({
      chatSaveMessage: persistSpy,
      chatListConversations: async () => []
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountBar(): Promise<void> {
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () =>
          h(SquadFeedbackBar, {
            msg,
            familiar: FAMILIAR
          })
      }
    })
    ;({ wrapper } = mountInApp(Host))
    useChatStore().addMessageTo(CONV_ID, msg)
    await settle(4)
  }

  it('toggles silent thumbs-up on and off with zero LLM turn', async () => {
    await mountBar()

    const upBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Thumbs up"]')!
    expect(upBtn).not.toBeNull()
    upBtn.click()
    await settle(4)

    expect(deliverSpy).not.toHaveBeenCalled()
    expect(msg.parts?.some((p) => p.type === 'squad-reaction' && p.reaction === 'up')).toBe(true)

    const removeUpBtn = document.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove thumbs up"]'
    )!
    expect(removeUpBtn).not.toBeNull()
    removeUpBtn.click()
    await settle(4)

    expect(msg.parts?.some((p) => p.type === 'squad-reaction')).toBe(false)
  })

  it('opens inline Teach input on thumbs-down, closes on Escape, and submits feedback via deliver', async () => {
    await mountBar()

    const downBtn = document.querySelector<HTMLButtonElement>('button[aria-label="Thumbs down"]')!
    downBtn.click()
    await settle(4)

    expect(msg.parts?.some((p) => p.type === 'squad-reaction' && p.reaction === 'down')).toBe(true)

    let input = document.querySelector<HTMLInputElement>('input[aria-label="Feedback for Pip"]')
    expect(input).not.toBeNull()
    expect(input!.placeholder).toBe('Tell Pip what to do differently or add to its playbook…')

    // Pressing Escape closes the Teach input
    input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await settle(2)
    expect(document.querySelector('input[aria-label="Feedback for Pip"]')).toBeNull()

    // Re-open via Teach button and submit a note
    const teachBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Teach'
    )!
    expect(teachBtn.getAttribute('aria-expanded')).toBe('false')
    teachBtn.click()
    await settle(2)
    expect(teachBtn.getAttribute('aria-expanded')).toBe('true')

    input = document.querySelector<HTMLInputElement>('input[aria-label="Feedback for Pip"]')!
    input.value = 'Always run lint before opening a PR'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle(2)

    const form = input.closest('form')!
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle(4)

    expect(deliverSpy).toHaveBeenCalledWith('Always run lint before opening a PR', 'pip', 'name')
    expect(document.querySelector('input[aria-label="Feedback for Pip"]')).toBeNull()
  })
})
