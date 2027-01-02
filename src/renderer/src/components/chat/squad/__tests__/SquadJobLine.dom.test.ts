import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computed, defineComponent, h, ref } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import SquadJobLine from '../SquadJobLine.vue'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { provideChatEmbed } from '@renderer/composables/useChatEmbed'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type {
  SquadFamiliarStatus,
  SquadJobLine as SquadJobLineData,
  SquadRosterEntry
} from '@shared/familiar/squadThread'
import type { Job } from '@shared/familiar/squad'

const CONV_ID = 'thread-pip'

const FAMILIAR: SquadRosterEntry = {
  id: 'pip',
  name: 'Pip',
  avatar: { species: 'fox', color: 'amber' },
  outcome: 'Ship fixes',
  on: true,
  agent: null
}

function makeStatus(overrides: Partial<SquadFamiliarStatus> = {}): SquadFamiliarStatus {
  return {
    familiar: 'pip',
    state: 'idle',
    asks: [],
    job: null,
    nextUp: [],
    tally: { doneToday: 0, inReview: 0, nextUp: 0 },
    waitReason: null,
    paused: false,
    squadPaused: false,
    lastFinishedAt: null,
    ...overrides
  }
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

    expect(document.body.textContent).toContain('In review')
    expect(document.body.textContent).toContain('Claude Sonnet 5.5')
    expect(document.body.textContent).toContain('Open job chat')
    const prLink = document.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/org/repo/pull/42"]'
    )
    expect(prLink).not.toBeNull()

    // Branch metadata is tucked behind the disclosure until expanded.
    expect(document.body.textContent).not.toContain('ws54/polish-feed')

    const stepsBtn = Array.from(document.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('2 steps')
    )!
    expect(stepsBtn).toBeTruthy()
    expect(stepsBtn.getAttribute('aria-expanded')).toBe('false')
    expect(document.body.textContent).not.toContain('Started in worktree ws54/polish-feed')

    stepsBtn.click()
    await settle(2)
    expect(stepsBtn.getAttribute('aria-expanded')).toBe('true')
    expect(document.body.textContent).toContain('ws54/polish-feed')
    expect(document.body.textContent).toContain('Started in worktree ws54/polish-feed')
    expect(document.body.textContent).toContain('Opened PR · moved to In Review')
  })

  it('shows ephemeral deterministic live activity while working and clears it when finished', async () => {
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [
        makeStatus({
          state: 'working',
          job: {
            id: 'job-9',
            title: 'Run checks',
            spaceId: 'kleron',
            chatId: 'job-chat-9',
            startedAt: 1_700_000_000_000
          }
        })
      ],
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

    const prose = document.querySelector<HTMLElement>('[data-testid="squad-job-prose"]')
    expect(prose).not.toBeNull()
    expect(prose!.className).toContain('chat-markdown')
    expect(prose!.className).toContain('text-base')
    expect(prose!.textContent).toContain('Rewrote the Squad prompt rules')
    expect(document.querySelector('[data-testid="squad-job-headline"]')).toBeNull()

    const receipt = document.querySelector<HTMLElement>('[data-testid="squad-job-receipt"]')
    expect(receipt).not.toBeNull()
    expect(receipt!.className).toContain('text-xs')
    expect(receipt!.className).toContain('text-dimmed')
    expect(receipt!.textContent).toContain('In review')
    expect(receipt!.textContent).not.toContain('ws60/soft-feed')
    expect(receipt!.textContent).toContain('2 steps')
    expect(receipt!.textContent).toContain('Open job chat')

    const toggle = document.querySelector<HTMLButtonElement>(
      '[data-testid="squad-job-details-toggle"]'
    )
    expect(toggle).not.toBeNull()
    toggle!.click()
    await settle(2)
    expect(document.querySelector('[data-testid="squad-job-details"]')?.textContent).toContain(
      'ws60/soft-feed'
    )

    expect(receipt!.querySelector('.border')).toBeNull()

    const prLink = receipt!.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/org/repo/pull/88"]'
    )
    expect(prLink).not.toBeNull()
    expect(prLink!.className).toContain('text-primary')
  })

  it('keeps started lines understated with a quiet live pulse while working and clears it on done (WS60-1)', async () => {
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [
        makeStatus({
          state: 'working',
          job: {
            id: 'job-10',
            title: 'Check feed polish',
            spaceId: 'kleron',
            chatId: 'job-chat-10',
            startedAt: 1_700_000_000_000
          }
        })
      ],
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

  it('does not show stale Working spinner or pulse on a started line when Familiar is idle', async () => {
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [makeStatus({ state: 'idle', job: null })],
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

    const line: SquadJobLineData = {
      jobId: 'job-stale',
      familiar: 'pip',
      event: 'started',
      title: 'Monday hygiene',
      spaceId: 'squad-sandbox',
      chatId: 'job-chat-stale',
      at: 1_700_000_000_000
    }

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () => h(SquadJobLine, { line, familiar: FAMILIAR })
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

    expect(document.querySelector('[data-testid="squad-live-pulse"]')).toBeNull()
    expect(document.querySelector('.animate-spin')).toBeNull()
    expect(document.querySelector('[data-testid="squad-job-started"]')?.textContent).toContain(
      'Started Monday hygiene.'
    )
    expect(document.querySelector('[data-testid="squad-job-receipt"]')?.textContent).toContain(
      'Started'
    )
    expect(document.querySelector('[data-testid="squad-job-receipt"]')?.textContent).not.toContain(
      'Working'
    )
  })

  it('shows Paused/Parked state on a started line when the job is currently parked', async () => {
    const parked: Job = {
      id: 'job-parked',
      familiar: 'pip',
      title: 'Monday hygiene',
      brief: 'Monday hygiene',
      trigger: 'message',
      branch: 'pip/monday-hygiene',
      worktree: null,
      spaceId: 'squad-sandbox',
      state: 'parked',
      parkedBy: 'pause',
      chatId: 'job-chat-parked',
      costUsd: 0,
      costBaseUsd: 0,
      paid: false,
      tries: 0,
      verifyTries: 0,
      createdAt: 1_700_000_000_000
    }
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [makeStatus({ state: 'paused', paused: true, job: null })],
      squadAsks: async () => [],
      squadSummary: async () => null,
      squadListParked: async () => [parked],
      squadList: async () => ({ familiars: [], broken: [], removedBuiltIns: [] }),
      onParserEvent: (cb: (event: Record<string, unknown>) => void) => {
        parserListeners.push(cb)
        return () => {
          parserListeners = parserListeners.filter((l) => l !== cb)
        }
      }
    })

    const line: SquadJobLineData = {
      jobId: 'job-parked',
      familiar: 'pip',
      event: 'started',
      title: 'Monday hygiene',
      spaceId: 'squad-sandbox',
      chatId: 'job-chat-parked',
      at: 1_700_000_000_000
    }

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () => h(SquadJobLine, { line, familiar: FAMILIAR })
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

    expect(document.querySelector('[data-testid="squad-live-pulse"]')).toBeNull()
    expect(document.querySelector('.animate-spin')).toBeNull()
    expect(document.querySelector('[data-testid="squad-job-started"]')?.textContent).toContain(
      'Paused Monday hygiene.'
    )
    expect(document.querySelector('[data-testid="squad-job-receipt"]')?.textContent).toContain(
      'Paused'
    )
  })

  it('keeps live pulse and live tool activity visible through asked and checks-failed while the job is active', async () => {
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [
        makeStatus({
          state: 'working',
          job: {
            id: 'job-11',
            title: 'Fix flaky tests',
            spaceId: 'kleron',
            chatId: 'job-chat-11',
            startedAt: 1_700_000_000_000
          }
        })
      ],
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

    const activeLine = ref<SquadJobLineData>({
      jobId: 'job-11',
      familiar: 'pip',
      event: 'checks-failed',
      title: 'Fix flaky tests',
      spaceId: 'kleron',
      chatId: 'job-chat-11',
      note: 'attempt 2/3',
      at: 1_700_000_000_000
    })

    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () => h(SquadJobLine, { line: activeLine.value, familiar: FAMILIAR })
      }
    })
    ;({ wrapper } = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: true,
          SquadSpaceChip: true,
          SquadFeedbackBar: true,
          SquadAskQuickActions: true
        }
      }
    }))
    await settle(4)

    expect(document.querySelector('[data-testid="squad-live-pulse"]')).not.toBeNull()
    for (const listener of parserListeners) {
      listener({
        type: 'agent:tool-use',
        agentId: 'job-chat-11',
        toolName: 'Bash',
        toolInput: { command: 'npx vitest run' }
      })
    }
    await settle(3)
    expect(document.body.textContent).toContain('Running tests')

    activeLine.value = { ...activeLine.value, event: 'asked', note: 'Wants to post on PR #12' }
    await settle(3)
    expect(document.querySelector('[data-testid="squad-live-pulse"]')).not.toBeNull()

    activeLine.value = { ...activeLine.value, event: 'done', note: 'All checks passed.' }
    await settle(3)
    expect(document.querySelector('[data-testid="squad-live-pulse"]')).toBeNull()
    expect(document.body.textContent).not.toContain('Running tests')
  })

  it('renders a compact inline Familiar avatar in popover/SideChat mode', async () => {
    const line: SquadJobLineData = {
      jobId: 'job-pop',
      familiar: 'pip',
      event: 'done',
      title: 'Tidy thread',
      spaceId: 'kleron',
      at: 1_700_000_000_000
    }
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        provideChatEmbed({ embedded: true, popover: true, hideFamiliarAvatars: false })
        return () => h(SquadJobLine, { line, familiar: FAMILIAR })
      }
    })
    ;({ wrapper } = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: {
            props: ['size'],
            template: '<span data-testid="compact-avatar" :data-size="size" />'
          },
          SquadSpaceChip: true,
          SquadFeedbackBar: true
        }
      }
    }))
    await settle(4)

    const avatar = document.querySelector('[data-testid="compact-avatar"]')
    expect(avatar).not.toBeNull()
    expect(avatar?.getAttribute('data-size')).toBe('20')
  })
})
