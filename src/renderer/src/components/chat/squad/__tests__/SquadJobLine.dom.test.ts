import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computed, defineComponent, h, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import SquadJobLine from '../SquadJobLine.vue'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type {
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

describe('SquadJobLine metadata strip, steps timeline, and live activity (WS54-6)', () => {
  let wrapper: VueWrapper
  let parserListeners: Array<(event: Record<string, unknown>) => void>

  beforeEach(() => {
    parserListeners = []
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [],
      squadAsks: async () => [],
      squadSummary: async () => null,
      squadListParked: async () => [],
      squadList: async () => ({ familiars: [], broken: [], removedBuiltIns: [] }),
      onParserEvent: (cb: (event: Record<string, unknown>) => void) => {
        parserListeners.push(cb)
        return () => {
          parserListeners = parserListeners.filter((l) => l !== cb)
        }
      }
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  it('renders borderless metadata strip and expands/collapses the N steps timeline with aria-expanded', async () => {
    const steps: SquadJobLineData[] = [
      {
        jobId: 'job-1',
        familiar: 'pip',
        event: 'started',
        title: 'Polish feed',
        spaceId: 'kleron',
        chatId: 'job-chat-1',
        branch: 'ws54/polish-feed',
        model: 'Claude Sonnet 5.5',
        at: 1_700_000_000_000
      },
      {
        jobId: 'job-1',
        familiar: 'pip',
        event: 'in-review',
        title: 'Polish feed',
        spaceId: 'kleron',
        prUrl: 'https://github.com/org/repo/pull/42',
        at: 1_700_000_060_000
      }
    ]

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () =>
          h(SquadJobLine, {
            line: steps[1],
            steps,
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
    await settle(4)

    // Metadata strip preserves branch, PR link, model header, and Open job chat
    expect(document.body.textContent).toContain('In review')
    expect(document.body.textContent).toContain('ws54/polish-feed')
    expect(document.body.textContent).toContain('Claude Sonnet 5.5')
    expect(document.body.textContent).toContain('Open job chat')
    const prLink = document.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/org/repo/pull/42"]'
    )
    expect(prLink).not.toBeNull()

    // Expandable "2 steps" toggle starts collapsed
    const stepsBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('2 steps')
    )!
    expect(stepsBtn).toBeTruthy()
    expect(stepsBtn.getAttribute('aria-expanded')).toBe('false')
    expect(document.body.textContent).not.toContain('Started in worktree ws54/polish-feed')

    // Clicking expands the chronological steps timeline
    stepsBtn.click()
    await settle(2)
    expect(stepsBtn.getAttribute('aria-expanded')).toBe('true')
    expect(document.body.textContent).toContain('Started in worktree ws54/polish-feed')
    expect(document.body.textContent).toContain('Opened PR · moved to In Review')
  })

  it('shows ephemeral deterministic live activity while working and clears it when finished', async () => {
    const activeLine = ref<SquadJobLineData>({
      jobId: 'job-9',
      familiar: 'pip',
      event: 'started',
      title: 'Run checks',
      spaceId: 'kleron',
      chatId: 'job-chat-9',
      at: 1_700_000_000_000
    })

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () =>
          h(SquadJobLine, {
            line: activeLine.value,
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
    await settle(4)

    // Emit live agent:tool-use event on the running job's chatId
    for (const listener of parserListeners) {
      listener({
        type: 'agent:tool-use',
        agentId: 'job-chat-9',
        toolName: 'Read',
        toolInput: { file_path: 'src/shared/familiar/squadFeed.ts' }
      })
    }
    await settle(3)
    expect(document.body.textContent).toContain('Reading squadFeed.ts')

    // Replacing in-place with next tool activity
    for (const listener of parserListeners) {
      listener({
        type: 'agent:tool-use',
        agentId: 'job-chat-9',
        toolName: 'Bash',
        toolInput: { command: 'npx vitest run' }
      })
    }
    await settle(3)
    expect(document.body.textContent).not.toContain('Reading squadFeed.ts')
    expect(document.body.textContent).toContain('Running tests')

    // Once the job finishes, the ephemeral one-liner disappears
    activeLine.value = { ...activeLine.value, event: 'done' }
    await settle(3)
    expect(document.body.textContent).not.toContain('Running tests')
  })

  it('leads with conversational prose at AgentMessage rhythm and demotes metadata to a muted receipt line (WS60-1)', async () => {
    const steps: SquadJobLineData[] = [
      {
        jobId: 'job-2',
        familiar: 'pip',
        event: 'started',
        title: 'Soften job line',
        spaceId: 'kleron',
        chatId: 'job-chat-2',
        branch: 'ws60/soft-feed',
        model: 'Claude Sonnet 5.5',
        at: 1_700_000_000_000
      },
      {
        jobId: 'job-2',
        familiar: 'pip',
        event: 'in-review',
        title: 'Soften job line',
        spaceId: 'kleron',
        prUrl: 'https://github.com/org/repo/pull/88',
        note: 'Rewrote the Squad prompt rules and softened `SquadJobLine.vue` so updates read like teammate messages.',
        at: 1_700_000_060_000
      }
    ]

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () =>
          h(SquadJobLine, {
            line: steps[1],
            steps,
            familiar: FAMILIAR
          })
      }
    })
    ;({ wrapper } = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          SquadFeedbackBar: true
        }
      }
    }))
    await settle(4)

    // Conversational prose leads at AgentMessage rhythm (text-base, chat-markdown), without card framing
    const prose = document.querySelector<HTMLElement>('[data-testid="squad-job-prose"]')
    expect(prose).not.toBeNull()
    expect(prose!.className).toContain('chat-markdown')
    expect(prose!.className).toContain('text-base')
    expect(prose!.textContent).toContain('Rewrote the Squad prompt rules')
    expect(document.querySelector('[data-testid="squad-job-headline"]')).toBeNull()

    // Receipt line sits underneath as a single muted, borderless inline strip
    const receipt = document.querySelector<HTMLElement>('[data-testid="squad-job-receipt"]')
    expect(receipt).not.toBeNull()
    expect(receipt!.className).toContain('text-xs')
    expect(receipt!.className).toContain('text-dimmed')
    expect(receipt!.textContent).toContain('In review')
    expect(receipt!.textContent).toContain('ws60/soft-feed')
    expect(receipt!.textContent).toContain('2 steps')
    expect(receipt!.textContent).toContain('Open job chat')

    // Space chip renders borderless (plain) inside the receipt line
    expect(receipt!.querySelector('.border')).toBeNull()

    // PR link stays primary & clickable
    const prLink = receipt!.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/org/repo/pull/88"]'
    )
    expect(prLink).not.toBeNull()
    expect(prLink!.className).toContain('text-primary')
  })

  it('keeps started lines understated with a quiet live pulse while working and clears it on done (WS60-1)', async () => {
    const activeLine = ref<SquadJobLineData>({
      jobId: 'job-10',
      familiar: 'pip',
      event: 'started',
      title: 'Check feed polish',
      spaceId: 'kleron',
      chatId: 'job-chat-10',
      at: 1_700_000_000_000
    })

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () =>
          h(SquadJobLine, {
            line: activeLine.value,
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
    await settle(4)

    const started = document.querySelector<HTMLElement>('[data-testid="squad-job-started"]')
    expect(started).not.toBeNull()
    expect(started!.className).toContain('text-muted')
    expect(document.querySelector('[data-testid="squad-live-pulse"]')).not.toBeNull()

    // Once done with conversational prose, started + pulse disappear and prose takes over
    activeLine.value = {
      ...activeLine.value,
      event: 'done',
      note: 'All checks passed and the feed polish is ready.'
    }
    await settle(3)
    expect(document.querySelector('[data-testid="squad-job-started"]')).toBeNull()
    expect(document.querySelector('[data-testid="squad-live-pulse"]')).toBeNull()
    expect(document.querySelector('[data-testid="squad-job-prose"]')?.textContent).toContain(
      'All checks passed'
    )
  })
})
