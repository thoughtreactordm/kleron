import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import type { SquadAskView, SquadRosterEntry } from '@shared/familiar/squadThread'
import type { ChatMessage } from '@renderer/types'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import HubSquadAsk from '../HubSquadAsk.vue'
import AgentMessage from '@renderer/components/chat/AgentMessage.vue'

function makeDocEditAsk(
  target: 'playbook' | 'you',
  overrides: Partial<SquadAskView> = {}
): SquadAskView {
  return {
    id: target === 'you' ? 'ask-you' : 'ask-pb',
    ask:
      target === 'you'
        ? {
            kind: 'doc-edit',
            target: 'you',
            op: 'append',
            summary: 'Prefer short PR descriptions',
            content: '- Prefer short PR descriptions',
            after: '- Prefer short PR descriptions'
          }
        : {
            kind: 'doc-edit',
            target: 'playbook',
            op: 'replace',
            summary: 'Run vue-tsc before pushing',
            section: 'Checks',
            find: '- Check types.',
            content: '- Run vue-tsc.',
            before: '- Check types.',
            after: '- Run vue-tsc.'
          },
    familiar: { id: 'pip', name: 'Pip', avatar: { species: 'fox', color: 'amber' } },
    spaceId: null,
    label:
      target === 'you'
        ? 'Update About you: Prefer short PR descriptions'
        : 'Update playbook: Run vue-tsc before pushing',
    job: null,
    options: [],
    createdAt: Date.now() - 10_000,
    ...overrides
  }
}

describe('HubSquadAsk & AgentMessage doc-edit proposal UI (WS60-8)', () => {
  let wrapper: VueWrapper
  let openAsks: SquadAskView[]
  let actAskSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    openAsks = []
    actAskSpy = vi.fn(async ({ id }: { id: string }) => {
      openAsks = openAsks.filter((a) => a.id !== id)
      return { id, state: 'done' }
    })
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [],
      squadAsks: async () => [...openAsks],
      squadSummary: async () => null,
      squadListParked: async () => [],
      squadList: async () => ({ familiars: [], broken: [], removedBuiltIns: [] }),
      squadActAsk: actAskSpy,
      chatSaveMessage: async () => {}
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('renders HubSquadAsk playbook diff preview and applies/dismisses via squadActAsk', async () => {
    const ask = makeDocEditAsk('playbook')
    openAsks = [ask]
    ;({ wrapper } = mountInApp(HubSquadAsk, {
      props: { ask, spaceName: '' },
      global: { stubs: { FamiliarAvatar: true, RaiseAllowancePopover: true } }
    }))
    await settle(4)

    const text = document.body.textContent ?? ''
    expect(text).toContain("Update Pip's playbook")
    expect(text).toContain('Run vue-tsc before pushing')
    expect(text).toContain('## Checks')
    expect(text).toContain('- - Check types.')
    expect(text).toContain('+ - Run vue-tsc.')

    const applyBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply to playbook'
    )!
    expect(applyBtn).toBeDefined()
    applyBtn.click()
    await settle(4)
    expect(actAskSpy).toHaveBeenCalledWith({ id: 'ask-pb', action: 'do' })

    const dismissBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Dismiss'
    )!
    expect(dismissBtn).toBeDefined()
    dismissBtn.click()
    await settle(4)
    expect(actAskSpy).toHaveBeenCalledWith({ id: 'ask-pb', action: 'dismiss' })
  })

  it('renders HubSquadAsk About you heading and Update About you primary button', async () => {
    const ask = makeDocEditAsk('you')
    openAsks = [ask]
    ;({ wrapper } = mountInApp(HubSquadAsk, {
      props: { ask, spaceName: '' },
      global: { stubs: { FamiliarAvatar: true, RaiseAllowancePopover: true } }
    }))
    await settle(4)

    const text = document.body.textContent ?? ''
    expect(text).toContain('Update About you')
    expect(text).toContain('Prefer short PR descriptions')
    expect(text).toContain('+ - Prefer short PR descriptions')

    const applyBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Update About you'
    )!
    expect(applyBtn).toBeDefined()
    applyBtn.click()
    await settle(4)
    expect(actAskSpy).toHaveBeenCalledWith({ id: 'ask-you', action: 'do' })
  })

  it('shows Proposed playbook edit / Proposed About you edit chip above inline apply ask in AgentMessage', async () => {
    const ask = makeDocEditAsk('you')
    openAsks = [ask]
    const familiar: SquadRosterEntry = {
      id: 'pip',
      name: 'Pip',
      avatar: { species: 'fox', color: 'amber' },
      outcome: 'Ship fixes',
      on: true,
      agent: null
    }
    const msg: ChatMessage = {
      id: 'msg-1',
      role: 'agent',
      content: 'I proposed adding that to About you.',
      timestamp: '2026-12-16T19:00:00.000Z',
      parts: [
        { type: 'text', text: 'I proposed adding that to About you.' },
        {
          type: 'tool-result',
          callId: 'c1',
          content: JSON.stringify({ askId: 'ask-you', target: 'you', op: 'append' })
        }
      ]
    }
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => 'thread-pip'))
        return () =>
          h(AgentMessage, {
            msg,
            familiar,
            editProposed: 'you',
            onMarkdownClick: () => {}
          })
      }
    })
    ;({ wrapper } = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          SquadFeedbackBar: true,
          MessageParts: true
        }
      }
    }))
    await useSquadStatusStore().refresh()
    await settle(4)

    const chip = document.querySelector('[data-testid="edit-proposed-chip"]')
    expect(chip?.textContent?.trim()).toBe('Proposed About you edit')
    const applyBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Update About you'
    )!
    expect(applyBtn).toBeDefined()
  })
})
