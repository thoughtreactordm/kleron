import { describe, expect, it } from 'vitest'
import { describeSquadTrigger, parseSquadSchedule } from '../../../../shared/familiar/squad'
import { BUILT_IN_FAMILIARS, builtInFile, CID_BRIEF_SECTION } from '../builtIns'
import {
  parseFamiliarFile,
  withAvatar,
  withEventTrigger,
  withOn,
  withSectionSchedule
} from '../familiarFile'

const file = (frontmatter: string, body = '# Playbook\n\nDo the work.\n'): string =>
  `---\n${frontmatter}\n---\n${body}`

const VALID = [
  'name: Pip',
  'avatar: { species: fox, color: teal, accent: lime }',
  'outcome: Keeps the docs true.',
  'on: true',
  'triggers:',
  '  - agent-todo',
  "  - schedule: 'fri 16:00'",
  'agent: claude:sonnet'
].join('\n')

const errorOf = (raw: string, id = 'pip'): string => {
  const result = parseFamiliarFile(id, raw)
  if (result.ok) throw new Error('expected the file to be broken')
  return result.error
}

describe('parseFamiliarFile', () => {
  it('reads the frontmatter and the playbook body', () => {
    const result = parseFamiliarFile('pip', file(VALID))
    expect(result).toEqual({
      ok: true,
      familiar: {
        id: 'pip',
        name: 'Pip',
        avatar: { species: 'fox', color: 'teal', accent: 'lime' },
        outcome: 'Keeps the docs true.',
        on: true,
        triggers: ['agent-todo', { schedule: 'fri 16:00' }],
        agent: 'claude:sonnet',
        playbook: '# Playbook\n\nDo the work.'
      }
    })
  })

  it('defaults on, triggers, agent and accent when they are left out', () => {
    const result = parseFamiliarFile(
      'pip',
      file('name: Pip\navatar: { species: owl, color: slate }\noutcome: Tidy.')
    )
    expect(result.ok && result.familiar).toMatchObject({
      on: false,
      triggers: [],
      agent: null,
      avatar: { species: 'owl', color: 'slate' }
    })
  })

  it("reads a schedule's playbook section, which must be text", () => {
    const sectioned = VALID.replace(
      "  - schedule: 'fri 16:00'",
      "  - schedule: 'fri 16:00'\n    section: '## Friday tidy '"
    )
    const result = parseFamiliarFile('pip', file(sectioned))
    expect(result.ok && result.familiar.triggers[1]).toEqual({
      schedule: 'fri 16:00',
      section: 'Friday tidy'
    })
    expect(errorOf(file(sectioned.replace("'## Friday tidy '", '[1, 2]')))).toMatch(/section/)
    expect(errorOf(file(sectioned.replace('section:', 'when:')))).toMatch(/isn't one Kleron knows/)
  })

  it('names the playbook section each built-in schedule works', () => {
    for (const builtIn of BUILT_IN_FAMILIARS) {
      const result = parseFamiliarFile(builtIn.id, builtIn.file)
      if (!result.ok) throw new Error(`${builtIn.id}: ${result.error}`)
      for (const t of result.familiar.triggers) {
        if (typeof t !== 'object') continue
        expect(t.section).toBeTruthy()
        expect(result.familiar.playbook).toContain(`## ${t.section}\n`)
      }
    }
  })

  it('parses every built-in, Vivi and Cid on and the rest off, with P1 triggers only', () => {
    const planners: string[] = []
    const on = ['vivi', 'cid']
    for (const builtIn of BUILT_IN_FAMILIARS) {
      const result = parseFamiliarFile(builtIn.id, builtIn.file)
      if (!result.ok) throw new Error(`${builtIn.id}: ${result.error}`)
      expect(result.familiar.on).toBe(on.includes(builtIn.id))
      expect(result.familiar.playbook).toMatch(/^# Playbook/)
      for (const t of result.familiar.triggers) {
        expect(t === 'agent-todo' || t === 'agent-planning' || typeof t === 'object').toBe(true)
      }
      if (result.familiar.triggers.includes('agent-planning')) planners.push(builtIn.id)
    }
    // Cid plans by default (spec-spec-to-ship K8).
    expect(planners).toEqual(['cid'])
  })

  it('reports what is wrong instead of throwing', () => {
    expect(errorOf('# Just a playbook\n')).toMatch(/no frontmatter/)
    expect(errorOf(file('name: [unclosed'))).toMatch(/valid YAML/)
    expect(errorOf(file(VALID.replace('name: Pip', 'name: ""')))).toMatch(/name is required/)
    expect(errorOf(file(VALID.replace('fox', 'dragon')))).toMatch(/avatar.species/)
    expect(errorOf(file(VALID.replace('accent: lime', 'accent: yellow')))).toMatch(/avatar.accent/)
    expect(errorOf(file(VALID.replace('agent-todo', 'on-a-whim')))).toMatch(/trigger/)
    expect(errorOf(file(VALID.replace('fri 16:00', 'fridays at four')))).toMatch(/schedule/)
    expect(errorOf(file(VALID.replace('on: true', 'on: yes please')))).toMatch(/on must be/)
    expect(errorOf(file(`id: someone-else\n${VALID}`))).toMatch(/doesn't match/)
    expect(errorOf(file(VALID), 'Not A Stem')).toMatch(/file name/)
  })
})

describe('parseSquadSchedule', () => {
  it('reads days and a time', () => {
    expect(parseSquadSchedule('mon 09:00')).toEqual({ weekdays: [1], time: '09:00' })
    expect(parseSquadSchedule('mon-fri 08:30')).toEqual({
      weekdays: [1, 2, 3, 4, 5],
      time: '08:30'
    })
    expect(parseSquadSchedule('weekdays 08:00')?.weekdays).toEqual([1, 2, 3, 4, 5])
    expect(parseSquadSchedule('daily 23:59')?.weekdays).toEqual([0, 1, 2, 3, 4, 5, 6])
    expect(parseSquadSchedule('fri-mon 07:00')?.weekdays).toEqual([0, 1, 5, 6])
    expect(parseSquadSchedule('Tue,THU 12:00')?.weekdays).toEqual([2, 4])
  })

  it('rejects anything else', () => {
    for (const bad of [
      'mon',
      '09:00',
      'mon 9:00',
      'mon 24:00',
      'funday 09:00',
      'mon-tue-wed 09:00'
    ]) {
      expect(parseSquadSchedule(bad)).toBeNull()
    }
  })
})

describe('withOn', () => {
  it('flips an existing on: line and keeps the rest as written', () => {
    const raw = file('name: Pip # the fox\non: true\noutcome: Docs.')
    const next = withOn(raw, false)
    expect(next).toBe(file('name: Pip # the fox\non: false\noutcome: Docs.'))
    expect(withOn(next, true)).toBe(raw)
  })

  it('adds on: when the file has none, and leaves the playbook alone', () => {
    const raw = file('name: Pip', 'on: not frontmatter\n')
    expect(withOn(raw, true)).toBe(file('name: Pip\non: true', 'on: not frontmatter\n'))
  })

  it('refuses a file with no frontmatter', () => {
    expect(() => withOn('# Just a playbook\n', true)).toThrow(/no frontmatter/)
  })

  it('round-trips through the parser', () => {
    const raw = file(VALID)
    const parsed = parseFamiliarFile('pip', withOn(raw, false))
    expect(parsed.ok && parsed.familiar.on).toBe(false)
  })
})

describe('withAvatar', () => {
  it('replaces a one-line avatar and keeps the rest as written', () => {
    const raw = file(VALID)
    const next = withAvatar(raw, { species: 'owl', color: 'slate' })
    expect(next).toBe(file(VALID.replace(/^avatar:.*$/m, 'avatar: { species: owl, color: slate }')))
    const parsed = parseFamiliarFile('pip', next)
    expect(parsed.ok && parsed.familiar.avatar).toEqual({ species: 'owl', color: 'slate' })
  })

  it('replaces a block avatar with its indented lines', () => {
    const raw = file('name: Pip\navatar:\n  species: fox\n  color: teal\noutcome: Docs.')
    expect(withAvatar(raw, { species: 'cat', color: 'rose', accent: 'lime' })).toBe(
      file('name: Pip\navatar: { species: cat, color: rose, accent: lime }\noutcome: Docs.')
    )
  })
})

describe('describeSquadTrigger', () => {
  it('names events and schedules in words', () => {
    expect(describeSquadTrigger('agent-todo')).toBe('Agent To Do cards')
    expect(describeSquadTrigger({ schedule: 'mon 09:00', section: 'Monday hygiene' })).toBe(
      'Every Mon at 09:00: Monday hygiene'
    )
    expect(describeSquadTrigger({ schedule: 'weekdays 08:00' })).toBe('Every weekday at 08:00')
  })
})

describe('withSectionSchedule', () => {
  const cid = builtInFile('cid')!

  it('moves the trigger that works the section, and nothing else', () => {
    const next = withSectionSchedule(cid, CID_BRIEF_SECTION, 'mon,wed 07:30')
    const parsed = parseFamiliarFile('cid', next)
    if (!parsed.ok) throw new Error(parsed.error)
    expect(parsed.familiar.triggers).toEqual([
      'agent-todo',
      'agent-planning',
      { schedule: 'mon,wed 07:30', section: CID_BRIEF_SECTION }
    ])
    expect(next.replace("'mon,wed 07:30'", "'weekdays 08:00'")).toBe(cid)
  })

  it('leaves a file with no such trigger as it was', () => {
    expect(withSectionSchedule(cid, 'Monday hygiene', 'daily 06:00')).toBe(cid)
  })
})

describe('a look with a tone', () => {
  it('keeps a tone other than soft, and writes it back with Change look', () => {
    const raw = file(
      'name: Pip\noutcome: Docs.\navatar: { species: cat, color: stone, tone: pastel }'
    )
    const parsed = parseFamiliarFile('pip', raw)
    expect(parsed.ok && parsed.familiar.avatar).toEqual({
      species: 'cat',
      color: 'stone',
      tone: 'pastel'
    })
    expect(withAvatar(raw, { species: 'fox', color: 'teal', tone: 'soft' })).toContain(
      'avatar: { species: fox, color: teal }'
    )
    expect(withAvatar(raw, { species: 'fox', color: 'teal', tone: 'rich' })).toContain(
      'avatar: { species: fox, color: teal, tone: rich }'
    )
  })
})

describe('withEventTrigger', () => {
  const triggersOf = (raw: string): unknown => {
    const parsed = parseFamiliarFile('pip', raw)
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.familiar.triggers
  }

  it('adds one line to a block list, and takes it out again', () => {
    const raw = file(VALID)
    const held = withEventTrigger(raw, 'agent-planning', true)
    expect(triggersOf(held)).toEqual(['agent-planning', 'agent-todo', { schedule: 'fri 16:00' }])
    expect(held).toBe(raw.replace('triggers:\n', 'triggers:\n  - agent-planning\n'))
    expect(withEventTrigger(held, 'agent-planning', false)).toBe(raw)
  })

  it('leaves a file that already says so as it was', () => {
    const raw = file(VALID)
    expect(withEventTrigger(raw, 'agent-todo', true)).toBe(raw)
    expect(withEventTrigger(raw, 'agent-planning', false)).toBe(raw)
  })

  it('drops a quoted trigger, and leaves the playbook alone', () => {
    const raw = file(
      VALID.replace('- agent-todo', "- 'agent-todo'"),
      '# Playbook\n\n- agent-todo\n'
    )
    const next = withEventTrigger(raw, 'agent-todo', false)
    expect(triggersOf(next)).toEqual([{ schedule: 'fri 16:00' }])
    expect(next.endsWith('---\n# Playbook\n\n- agent-todo\n')).toBe(true)
  })

  it('writes a flow list, or no list, back whole', () => {
    const flow = file(VALID.replace(/triggers:[\s\S]*?(?=agent:)/, 'triggers: [agent-todo]\n'))
    expect(triggersOf(withEventTrigger(flow, 'agent-planning', true))).toEqual([
      'agent-todo',
      'agent-planning'
    ])
    const none = file('name: Pip\noutcome: Docs.\navatar: { species: cat, color: stone }')
    expect(triggersOf(withEventTrigger(none, 'agent-planning', true))).toEqual(['agent-planning'])
  })

  it('gives Cid planning back after you take it away', () => {
    const cid = builtInFile('cid')!
    const off = withEventTrigger(cid, 'agent-planning', false)
    expect(off).not.toContain('agent-planning\n')
    expect(withEventTrigger(off, 'agent-planning', true)).not.toBe(off)
  })
})
