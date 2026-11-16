import { describe, expect, it } from 'vitest'
import { buildHubWelcome, type HubWelcomeInput } from '../hubWelcome'

const at = (hour: number): Date => new Date(2026, 10, 15, hour, 0, 0)

const base = (over: Partial<HubWelcomeInput> = {}): HubWelcomeInput => ({
  now: at(9),
  modeUnset: false,
  spaces: [
    { id: 'a', name: 'kleron', live: true },
    { id: 'b', name: 'oscine', live: true },
    { id: 'c', name: 'notes', live: false }
  ],
  needsYou: [],
  restoredIds: [],
  ...over
})

const ids = (input: HubWelcomeInput): string[] => buildHubWelcome(input).starters.map((s) => s.id)

describe('buildHubWelcome', () => {
  it('greets by time of day', () => {
    expect(buildHubWelcome(base({ now: at(8) })).title).toBe('Good morning')
    expect(buildHubWelcome(base({ now: at(13) })).title).toBe('Good afternoon')
    expect(buildHubWelcome(base({ now: at(19) })).title).toBe('Good evening')
    expect(buildHubWelcome(base({ now: at(2) })).title).toBe('Working late')
  })

  it('offers help choosing a mode before one is picked', () => {
    const w = buildHubWelcome(base({ modeUnset: true }))
    expect(w.starters[0].id).toBe('choose-mode')
    expect(w.starters.some((s) => s.id === 'dispatch')).toBe(false)
  })

  it('offers to set up the first project with no spaces', () => {
    expect(ids(base({ spaces: [] }))[0]).toBe('first-project')
  })

  it('names restored spaces and items that need you', () => {
    const w = buildHubWelcome(
      base({
        restoredIds: ['a', 'b'],
        needsYou: [
          { spaceId: 'b', createdAt: 5 },
          { spaceId: 'b', createdAt: 9 }
        ]
      })
    )
    expect(w.description).toBe(
      'kleron and oscine are back where you left them. 2 things need you in oscine.'
    )
  })

  it("leads with what's blocking the longest-waiting space", () => {
    const w = buildHubWelcome(
      base({
        needsYou: [
          { spaceId: 'a', createdAt: 20 },
          { spaceId: 'b', createdAt: 10 }
        ]
      })
    )
    expect(w.description).toBe('2 things need you.')
    expect(w.starters.map((s) => s.label)).toEqual([
      "What's blocking oscine?",
      'Catch me up on kleron',
      'Summarise every board',
      'Send a task to kleron'
    ])
  })

  it('catches up on a different space than the blocked one', () => {
    const w = buildHubWelcome(base({ needsYou: [{ spaceId: 'a', createdAt: 1 }] }))
    expect(w.starters[1].label).toBe('Catch me up on oscine')
  })

  it('fills from the quiet pool, rotating by the hour', () => {
    const nine = buildHubWelcome(base({ now: at(9) }))
    const ten = buildHubWelcome(base({ now: at(10) }))
    expect(nine.description).toBe("Everything's quiet.")
    expect(nine.starters).toHaveLength(4)
    expect(nine.starters[3].id).toMatch(/^quiet-/)
    expect(nine.starters[3].id).not.toBe(ten.starters[3].id)
  })

  it('skips "every board" with a single space', () => {
    const w = ids(base({ spaces: [{ id: 'a', name: 'kleron', live: false }] }))
    expect(w).not.toContain('every-board')
    expect(w.slice(0, 2)).toEqual(['catch-up', 'dispatch'])
    expect(w).toHaveLength(4)
  })
})
