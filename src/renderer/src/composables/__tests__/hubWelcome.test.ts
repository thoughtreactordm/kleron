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
})
