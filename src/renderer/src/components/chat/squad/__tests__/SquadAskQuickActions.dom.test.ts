import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import SquadAskQuickActions from '../SquadAskQuickActions.vue'
import SquadJobLine from '../SquadJobLine.vue'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { useChatStore } from '@renderer/stores/chat'
import { useSquadStatusStore } from '@renderer/stores/squadStatus'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type {
  SquadAskView,
  SquadJobLine as SquadJobLineData,
  SquadRosterEntry
} from '@shared/familiar/squadThread'

const CONV_ID = 'thread-pip'

const FAMILIAR: SquadRosterEntry = {
  id: 'pip',
  name: 'Pip',
  avatar: { species: 'fox', color: 'amber' },
  outcome: 'Ship fixes',
  on: true,
  agent: null
}

function makeLine(overrides: Partial<SquadJobLineData> = {}): SquadJobLineData {
  return {
    jobId: 'job-1',
    familiar: 'pip',
    event: 'asked',
    title: 'Clean up branches',
    spaceId: 'kleron',
    note: 'Wants to delete: stale branch feat/old',
    at: 1_700_000_000_000,
    ...overrides
  }
}

function makeDeleteAsk(id = 'ask-1'): SquadAskView {
  return {
    id,
    ask: {
      kind: 'delete',
      jobId: 'job-1',
      what: 'stale branch feat/old',
      target: 'branch feat/old'
    },
    familiar: { id: 'pip', name: 'Pip', avatar: { species: 'fox', color: 'amber' } },
    spaceId: 'kleron',
    label: 'Delete stale branch feat/old',
    job: { id: 'job-1', title: 'Clean up branches', chatId: 'job-chat-1', state: 'running' },
    options: [],
    createdAt: 1_700_000_000_000
  }
}

describe('SquadJobLine inline ask quick-reply chips (WS54-5)', () => {
  let wrapper: VueWrapper
  let openAsks: SquadAskView[]
  let actAskSpy: ReturnType<typeof vi.fn>
  let persistSpy: ReturnType<typeof vi.fn>

  beforeEach(() => {
    openAsks = [makeDeleteAsk()]
    actAskSpy = vi.fn(async ({ id }: { id: string }) => {
      openAsks = openAsks.filter((a) => a.id !== id)
      return { id, state: 'done' }
    })
    persistSpy = vi.fn(async () => {})
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [],
      squadAsks: async () => [...openAsks],
      squadSummary: async () => null,
      squadListParked: async () => [],
      squadList: async () => ({ familiars: [], broken: [], removedBuiltIns: [] }),
      squadActAsk: actAskSpy,
      chatSaveMessage: persistSpy
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountJobLine(line: SquadJobLineData): Promise<void> {
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () =>
          h(SquadJobLine, {
            line,
            familiar: FAMILIAR
          })
      }
    })
    ;({ wrapper } = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          SquadSpaceChip: true,
          SquadFeedbackBar: true
        }
      }
    }))
    await useSquadStatusStore().refresh()
    await settle(4)
  }

  it('renders inline action chips for an open ask, resolves via IPC, appends user reply, and hides chips', async () => {
    await mountJobLine(makeLine())

    const buttons = (): (string | undefined)[] =>
      Array.from(document.querySelectorAll('button')).map((b) => b.textContent?.trim())
    expect(buttons()).toContain('Delete')
    expect(buttons()).toContain('Keep')

    const deleteBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Delete'
    )!
    deleteBtn.click()
    await settle(6)

    expect(actAskSpy).toHaveBeenCalledWith({ id: 'ask-1', action: 'do' })

    expect(buttons()).not.toContain('Delete')
    expect(buttons()).not.toContain('Keep')

    const messages = useChatStore().getMessagesFor(CONV_ID)
    expect(messages).toHaveLength(1)
    expect(messages[0].role).toBe('user')
    expect(messages[0].content).toBe('Delete')
    expect(messages[0].parts).toEqual([
      {
        type: 'squad-ask-answer',
        askId: 'ask-1',
        action: 'do',
        context: 'Answered Clean up branches'
      }
    ])
  })

  it('spins Dismiss on a stuck job without a card while it is dismissed', async () => {
    openAsks = [
      {
        ...makeDeleteAsk(),
        ask: { kind: 'stuck', jobId: 'job-1' } as SquadAskView['ask'],
        job: { id: 'job-1', title: 'Clean up branches', chatId: null, state: 'stuck' }
      }
    ]
    let finish = (): void => {}
    actAskSpy.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    await mountJobLine(makeLine({ note: undefined }))

    const dismiss = wrapper.findAll('button').find((b) => b.text() === 'Dismiss')!
    await dismiss.trigger('click')
    expect(dismiss.find('.animate-spin').exists()).toBe(true)

    finish()
    await settle(4)
  })

  it('hides chips when no open ask matches the asked line', async () => {
    openAsks = []
    await mountJobLine(makeLine())

    const labels = Array.from(document.querySelectorAll('button')).map((b) => b.textContent?.trim())
    expect(labels).not.toContain('Delete')
    expect(labels).not.toContain('Keep')
  })

  it('renders doc-edit diff preview, Apply/Dismiss chips, and batched Apply all (N) (WS60-8)', async () => {
    const playbookAsk: SquadAskView = {
      id: 'ask-pb',
      ask: {
        kind: 'doc-edit',
        target: 'playbook',
        op: 'replace',
        summary: 'Run lint before commit',
        section: 'Checks',
        find: '- Run unit tests.',
        content: '- Run lint and unit tests.',
        before: '- Run unit tests.',
        after: '- Run lint and unit tests.'
      },
      familiar: { id: 'pip', name: 'Pip', avatar: { species: 'fox', color: 'amber' } },
      spaceId: null,
      label: 'Update playbook: Run lint before commit',
      job: null,
      options: [],
      createdAt: 1_700_000_000_000
    }
    openAsks = [playbookAsk]

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () => h(SquadAskQuickActions, { asks: [playbookAsk] })
      }
    })
    ;({ wrapper } = mountInApp(Host))
    await useSquadStatusStore().refresh()
    await settle(4)

    const text = document.body.textContent ?? ''
    expect(text).toContain("Update Pip's playbook")
    expect(text).toContain('Run lint before commit')
    expect(text).toContain('## Checks')
    expect(text).toContain('- - Run unit tests.')
    expect(text).toContain('+ - Run lint and unit tests.')

    const applyBtn = Array.from(document.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Apply to playbook'
    )!
    expect(applyBtn).toBeDefined()
    applyBtn.click()
    await settle(6)

    expect(actAskSpy).toHaveBeenCalledWith({ id: 'ask-pb', action: 'do' })
    wrapper.unmount()

    const actManySpy = vi.fn(async () => ({ succeeded: ['ask-1', 'ask-2'], failed: [] }))
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [],
      squadAsks: async () => [],
      squadSummary: async () => null,
      squadListParked: async () => [],
      squadList: async () => ({ familiars: [], broken: [], removedBuiltIns: [] }),
      squadActAsks: actManySpy,
      chatSaveMessage: persistSpy
    })
    const batchAsks: SquadAskView[] = [
      { ...playbookAsk, id: 'ask-1' },
      { ...playbookAsk, id: 'ask-2' }
    ]
    const BatchHost = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () => h(SquadAskQuickActions, { asks: batchAsks })
      }
    })
    ;({ wrapper } = mountInApp(BatchHost))
    await settle(4)

    const batchBtns = Array.from(document.querySelectorAll('button')).map((b) =>
      b.textContent?.trim()
    )
    expect(batchBtns).toContain('Apply all (2)')
    expect(batchBtns).toContain('Dismiss all')
  })
})
