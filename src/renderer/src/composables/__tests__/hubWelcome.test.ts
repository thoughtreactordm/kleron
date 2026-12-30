import { describe, expect, it, vi } from 'vitest'

vi.mock('@renderer/composables/useSpacesStrip', () => ({ useSpacesStrip: vi.fn() }))
vi.mock('@renderer/composables/useNeedsYou', () => ({ useNeedsYou: vi.fn() }))

import { buildHubWelcome, QUIET_HEADING, type HubWelcomeInput } from '../hubWelcome'

const base = (over: Partial<HubWelcomeInput> = {}): HubWelcomeInput => ({
  spaces: [
    { id: 'a', name: 'kleron', live: true, agents: [] },
    { id: 'b', name: 'oscine', live: true, agents: [] },
    { id: 'c', name: 'notes', live: false, agents: [] }
  ],
  needsYou: [],
  ...over
})

describe('buildHubWelcome (Calm Pulse)', () => {
  it('returns the quiet heading when 0 waiting and 0 running', () => {
    const w = buildHubWelcome(base())
    expect(w.quiet).toBe(true)
    expect(w.quietHeading).toBe(QUIET_HEADING)
    expect(w.summaryText).toBe('What would you like to work on?')
    expect(w.segments).toEqual([])
    expect(w.liveCount).toBe(2)
    expect(w.waitingCount).toBe(0)
    expect(w.runningCount).toBe(0)
  })

  it('returns the quiet heading when there are no spaces yet', () => {
    const w = buildHubWelcome(base({ spaces: [] }))
    expect(w.quiet).toBe(true)
    expect(w.liveCount).toBe(0)
    expect(w.firstActiveSpaceId).toBeNull()
  })

  it('builds a catch-up sentence naming a single waiting space as a clickable link', () => {
    const w = buildHubWelcome(
      base({
        needsYou: [{ spaceId: 'b', createdAt: 10 }]
      })
    )
    expect(w.quiet).toBe(false)
    expect(w.waitingCount).toBe(1)
    expect(w.summaryText).toBe('oscine has 1 thing waiting on you.')
    expect(w.segments.filter((s) => s.kind === 'space')).toEqual([
      { kind: 'space', spaceId: 'b', name: 'oscine' }
    ])
  })

  it('orders waiting spaces oldest-first and caps named spaces at 3', () => {
    const w = buildHubWelcome({
      spaces: [
        { id: 's1', name: 'alpha', live: true },
        { id: 's2', name: 'beta', live: true },
        { id: 's3', name: 'gamma', live: true },
        { id: 's4', name: 'delta', live: true }
      ],
      needsYou: [
        { spaceId: 's4', createdAt: 40 },
        { spaceId: 's2', createdAt: 10 },
        { spaceId: 's3', createdAt: 20 },
        { spaceId: 's1', createdAt: 30 }
      ]
    })
    const spaceSegs = w.segments.filter((s) => s.kind === 'space')
    expect(spaceSegs).toEqual([
      { kind: 'space', spaceId: 's2', name: 'beta' },
      { kind: 'space', spaceId: 's3', name: 'gamma' },
      { kind: 'space', spaceId: 's1', name: 'alpha' }
    ])
    expect(w.summaryText).toBe('4 things need you across beta, gamma, and alpha and 1 more.')
  })

  it('combines waiting and running spaces in a single human-voice sentence', () => {
    const w = buildHubWelcome(
      base({
        spaces: [
          { id: 'a', name: 'kleron', live: true, agents: [] },
          {
            id: 'b',
            name: 'oscine',
            live: true,
            agents: [{ name: 'Build UI', step: 'Editing', conversationId: 'conv-b' }]
          }
        ],
        needsYou: [
          { spaceId: 'a', createdAt: 5 },
          { spaceId: 'a', createdAt: 9 }
        ]
      })
    )
    expect(w.quiet).toBe(false)
    expect(w.waitingCount).toBe(2)
    expect(w.runningCount).toBe(1)
    expect(w.summaryText).toBe('2 things need you in kleron, while oscine is still running.')
    expect(w.segments.filter((s) => s.kind === 'space')).toEqual([
      { kind: 'space', spaceId: 'a', name: 'kleron' },
      { kind: 'space', spaceId: 'b', name: 'oscine' }
    ])
    expect(w.firstActiveSpaceId).toBe('b')
    expect(w.firstActiveConversationId).toBe('conv-b')
  })

  it('builds a running-only sentence when 0 waiting and jobs are active', () => {
    const w = buildHubWelcome(
      base({
        spaces: [
          {
            id: 'a',
            name: 'kleron',
            live: true,
            agents: [{ name: 'Refactor', step: 'Running tests', conversationId: 'conv-a' }]
          },
          {
            id: 'b',
            name: 'oscine',
            live: true,
            agents: [{ name: 'Docs', step: 'Writing', conversationId: 'conv-b' }]
          }
        ]
      })
    )
    expect(w.quiet).toBe(false)
    expect(w.waitingCount).toBe(0)
    expect(w.runningCount).toBe(2)
    expect(w.summaryText).toBe('kleron and oscine have 2 runs in progress.')
    expect(w.firstActiveSpaceId).toBe('a')
    expect(w.firstActiveConversationId).toBe('conv-a')
  })

  it('weaves concrete actionText into the catch-up sentence for 1 to 3 waiting items', () => {
    const single = buildHubWelcome(
      base({
        needsYou: [{ spaceId: 'a', createdAt: 10, actionText: 'Allow vitest run' }]
      })
    )
    expect(single.summaryText).toBe('kleron needs you: Allow vitest run.')

    const multi = buildHubWelcome({
      spaces: [
        { id: 'a', name: 'kleron', live: true, agents: [] },
        { id: 'b', name: 'kleron-site', live: true, agents: [] },
        {
          id: 'c',
          name: 'oscine',
          live: true,
          agents: [{ name: 'Docs', step: 'Writing', conversationId: 'conv-c' }]
        }
      ],
      needsYou: [
        { spaceId: 'a', createdAt: 10, actionText: 'Allow vitest run' },
        { spaceId: 'b', createdAt: 20, actionText: 'Review 4-file plan.' }
      ]
    })
    expect(multi.waitingCount).toBe(2)
    expect(multi.runningCount).toBe(1)
    expect(multi.summaryText).toBe(
      'kleron — Allow vitest run, and kleron-site — Review 4-file plan, while oscine is still running.'
    )
  })

  it('surfaces Mission needs-you milestones as clickable mission segments and counts them in waitingCount', () => {
    const w = buildHubWelcome(
      base({
        missions: [
          {
            id: 'm1',
            conversationId: 'conv-m1',
            title: 'Hub 2.0',
            status: 'active',
            updatedAt: 50,
            milestones: [
              {
                id: 'ms1',
                title: 'Wire Mission auto-resume',
                status: 'needs-you',
                spaceId: 'a',
                childChatId: null,
                updatedAt: 50
              }
            ]
          },
          {
            id: 'm-done',
            conversationId: 'conv-done',
            title: 'Old Mission',
            status: 'completed',
            milestones: [
              {
                id: 'ms-done',
                title: 'Ignored',
                status: 'needs-you'
              }
            ]
          }
        ]
      })
    )
    expect(w.quiet).toBe(false)
    expect(w.waitingCount).toBe(1)
    expect(w.summaryText).toBe('Hub 2.0 needs you: Wire Mission auto-resume.')
    expect(w.segments.filter((s) => s.kind === 'mission')).toEqual([
      { kind: 'mission', missionId: 'm1', conversationId: 'conv-m1', title: 'Hub 2.0' }
    ])
  })

  it('surfaces interrupted and paused Missions with friendly pause reasons and ignores user pauses', () => {
    const w = buildHubWelcome(
      base({
        missions: [
          {
            id: 'm-restart',
            conversationId: 'conv-1',
            title: 'Nightly build',
            status: 'interrupted',
            pauseReason: 'app-restart',
            updatedAt: 10,
            milestones: []
          },
          {
            id: 'm-failed',
            conversationId: 'conv-2',
            title: 'API migration',
            status: 'paused',
            pauseReason: 'child-failed',
            updatedAt: 20,
            milestones: []
          },
          {
            id: 'm-turns',
            conversationId: 'conv-3',
            title: 'Docs sweep',
            status: 'paused',
            pauseReason: 'max-auto-turns',
            updatedAt: 30,
            milestones: []
          },
          {
            id: 'm-user',
            conversationId: 'conv-4',
            title: 'On hold',
            status: 'paused',
            pauseReason: 'user',
            updatedAt: 40,
            milestones: []
          }
        ]
      })
    )
    expect(w.waitingCount).toBe(3)
    expect(w.summaryText).toBe(
      'Nightly build — interrupted after restart, API migration — paused after a milestone failed, and Docs sweep — paused for check-in.'
    )
  })

  it('deduplicates waiting Mission milestones already in needsYou while keeping contextual action text', () => {
    const withNeedsAction = buildHubWelcome(
      base({
        needsYou: [
          {
            spaceId: 'a',
            conversationId: 'child-1',
            actionText: 'Allow vitest run',
            createdAt: 10
          }
        ],
        missions: [
          {
            id: 'm1',
            conversationId: 'conv-m1',
            title: 'Hub 2.0',
            status: 'active',
            milestones: [
              {
                id: 'ms1',
                title: 'Run vitest suite',
                status: 'needs-you',
                spaceId: 'a',
                childChatId: 'child-1'
              }
            ]
          }
        ]
      })
    )
    expect(withNeedsAction.waitingCount).toBe(1)
    expect(withNeedsAction.summaryText).toBe('kleron needs you: Allow vitest run.')

    // If the needsYou item omitted actionText, fall back to the deduplicated milestone context.
    const fallbackToMilestone = buildHubWelcome(
      base({
        needsYou: [{ spaceId: 'a', conversationId: 'child-1', createdAt: 10 }],
        missions: [
          {
            id: 'm1',
            conversationId: 'conv-m1',
            title: 'Hub 2.0',
            status: 'active',
            milestones: [
              {
                id: 'ms1',
                title: 'Wire Mission auto-resume',
                status: 'needs-you',
                spaceId: 'a',
                childChatId: 'child-1'
              }
            ]
          }
        ]
      })
    )
    expect(fallbackToMilestone.waitingCount).toBe(1)
    expect(fallbackToMilestone.summaryText).toBe('kleron needs you: Wire Mission auto-resume.')
  })

  it('counts unrepresented running Mission milestones in runningCount without double-counting live agents', () => {
    const w = buildHubWelcome(
      base({
        spaces: [
          {
            id: 'a',
            name: 'kleron',
            live: true,
            agents: [{ name: 'Worker', step: 'Running', conversationId: 'child-live' }]
          }
        ],
        missions: [
          {
            id: 'm1',
            conversationId: 'conv-m1',
            title: 'Hub 2.0',
            status: 'active',
            milestones: [
              {
                id: 'ms-dup',
                title: 'Already tracked',
                status: 'running',
                spaceId: 'a',
                childChatId: 'child-live'
              },
              {
                id: 'ms-bg',
                title: 'Background milestone',
                status: 'running',
                spaceId: 'c',
                childChatId: 'child-bg'
              }
            ]
          }
        ]
      })
    )
    expect(w.quiet).toBe(false)
    expect(w.runningCount).toBe(2)
    expect(w.summaryText).toBe('kleron and Hub 2.0 have 2 runs in progress.')
  })
})
