import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { computed, defineComponent, h } from 'vue'
import type { VueWrapper } from '@vue/test-utils'
import ChatMessageList from '../ChatMessageList.vue'
import { provideChatConversation } from '@renderer/composables/useChatConversation'
import { mountInApp, settle, stubWindowApi } from '@renderer/__tests__/mount'
import type { ChatMessage } from '@renderer/types'
import type { SquadJobLine, SquadRosterEntry } from '@shared/familiar/squadThread'

const CONV_ID = 'thread-pip'

const FAMILIAR: SquadRosterEntry = {
  id: 'pip',
  name: 'Pip',
  avatar: { species: 'fox', color: 'amber' },
  outcome: 'Ship fixes',
  on: true,
  agent: null
}

const AvatarStub = defineComponent({
  props: {
    expression: { type: String, default: 'idle' }
  },
  setup(props) {
    return () => h('div', { 'data-testid': 'familiar-avatar', 'data-expression': props.expression })
  }
})

function agentMsg(id: string, content: string, agentLabel: string, ts: string): ChatMessage {
  return {
    id,
    role: 'agent',
    content,
    agentLabel,
    timestamp: ts
  }
}

function userMsg(id: string, content: string, ts: string): ChatMessage {
  return {
    id,
    role: 'user',
    content,
    timestamp: ts
  }
}

function jobLineMsg(id: string, line: Partial<SquadJobLine>): ChatMessage {
  const full: SquadJobLine = {
    jobId: 'job-1',
    familiar: 'pip',
    event: 'started',
    title: 'Fix JSON bug',
    spaceId: 'kleron',
    model: 'Claude Sonnet 5.5',
    at: 1_700_000_000_000,
    ...line
  }
  return {
    id,
    role: 'system',
    content: full.title,
    timestamp: new Date(full.at).toISOString(),
    parts: [{ type: 'squad-job-line', line: full }]
  }
}

describe('ChatMessageList conversational feed folding & grouping (WS54-6)', () => {
  let wrapper: VueWrapper

  beforeEach(() => {
    stubWindowApi({
      spacesList: async () => [],
      squadStatus: async () => [],
      squadAsks: async () => [],
      squadSummary: async () => null,
      squadListParked: async () => [],
      squadList: async () => ({ familiars: [], broken: [], removedBuiltIns: [] })
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    document.body.innerHTML = ''
  })

  async function mountList(
    messages: ChatMessage[],
    familiar: SquadRosterEntry | null
  ): Promise<void> {
    const Host = defineComponent({
      setup() {
        provideChatConversation(computed(() => CONV_ID))
        return () =>
          h(ChatMessageList, {
            messages,
            timestamps: !!familiar,
            familiar
          })
      }
    })
    ;({ wrapper } = mountInApp(Host, {
      global: {
        stubs: {
          FamiliarAvatar: AvatarStub,
          SquadSpaceChip: true,
          SquadFeedbackBar: true,
          ChatFileReference: true
        }
      }
    }))
    await settle(4)
  }

  it('groups consecutive Familiar posts on the same model, breaks on model change, and folds job lines & steers', async () => {
    const baseAt = Date.parse('2026-12-09T15:03:00.000Z')
    const messages: ChatMessage[] = [
      agentMsg('a1', 'Looking into it.', 'Claude Sonnet 5.5', '2026-12-09T15:00:00.000Z'),
      agentMsg('a2', 'Found the root cause.', 'Claude Sonnet 5.5', '2026-12-09T15:01:00.000Z'),
      agentMsg('a3', 'Switched models to double-check.', 'GPT-5.4', '2026-12-09T15:02:00.000Z'),
      userMsg('u1', 'Keep it simple', '2026-12-09T15:03:00.000Z'),
      jobLineMsg('s1', {
        jobId: 'job-1',
        event: 'steered',
        title: 'WS54-6',
        note: 'Keep it simple',
        at: baseAt + 10_000
      }),
      jobLineMsg('j1', {
        jobId: 'job-2',
        event: 'started',
        title: 'Add tests',
        at: baseAt + 20_000
      }),
      jobLineMsg('j2', {
        jobId: 'job-2',
        event: 'in-review',
        title: 'Add tests',
        prUrl: 'https://github.com/org/repo/pull/99',
        at: baseAt + 30_000
      })
    ]

    await mountList(messages, FAMILIAR)

    // Avatars: a1 (group lead), a3 (model changed to GPT-5.4), j2 (after user bubble u1) -> 3 avatars (a2 is grouped)
    const avatars = document.querySelectorAll('[data-testid="familiar-avatar"]')
    expect(avatars).toHaveLength(3)

    // Steered system line folded onto user bubble u1 as subtle context caption
    expect(document.body.textContent).toContain('Sent to WS54-6')
    expect(document.querySelector('[data-message-id="s1"]')).toBeNull()

    // Two job lines for job-2 folded into one living row with "2 steps"
    expect(document.querySelector('[data-message-id="j1"]')).toBeNull()
    expect(document.querySelector('[data-message-id="j2"]')).not.toBeNull()
    expect(document.body.textContent).toContain('2 steps')
  })

  it('breaks groups across time gaps and renders quiet session time dividers in Familiar threads', async () => {
    const messages: ChatMessage[] = [
      agentMsg('a1', 'Morning check.', 'Claude Sonnet 5.5', '2026-12-09T09:00:00.000Z'),
      agentMsg('a2', 'Still checking.', 'Claude Sonnet 5.5', '2026-12-09T09:05:00.000Z'),
      agentMsg('a3', 'Afternoon follow-up.', 'Claude Sonnet 5.5', '2026-12-09T11:30:00.000Z'),
      agentMsg('a4', 'Next day update.', 'Claude Sonnet 5.5', '2026-12-10T08:00:00.000Z')
    ]

    await mountList(messages, FAMILIAR)

    // a1 (lead), a3 (after 2h25m gap), a4 (next day) -> 3 avatars; a2 stays grouped with a1.
    expect(document.querySelectorAll('[data-testid="familiar-avatar"]')).toHaveLength(3)
    // Day dividers on a1 and a4; quiet intra-day time divider on a3 only.
    expect(document.querySelectorAll('[data-testid="chat-day-divider"]')).toHaveLength(2)
    expect(document.querySelectorAll('[data-testid="chat-time-divider"]')).toHaveLength(1)
  })

  it('renders standard chats with model badges and without Familiar avatars or conversational folding', async () => {
    const messages: ChatMessage[] = [
      agentMsg('a1', 'Standard reply one.', 'Claude Sonnet 5.5', '2026-12-09T15:00:00.000Z'),
      agentMsg('a2', 'Standard reply two.', 'Claude Sonnet 5.5', '2026-12-09T15:01:00.000Z')
    ]

    await mountList(messages, null)

    expect(document.querySelectorAll('[data-testid="familiar-avatar"]')).toHaveLength(0)
    // Both standard agent messages render their own standalone model label
    const matches = document.body.textContent?.match(/Claude Sonnet 5\.5/g) ?? []
    expect(matches.length).toBeGreaterThanOrEqual(2)
  })
})
