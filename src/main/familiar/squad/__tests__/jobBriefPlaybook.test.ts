import { describe, expect, it } from 'vitest'
import type { Familiar } from '../../../../shared/familiar/squad'
import { builtInFile } from '../builtIns'
import { parseFamiliarFile } from '../familiarFile'
import { jobBrief, playbookFor } from '../jobBrief'

// ---------------------------------------------------------------------------
// A job's brief carries only the playbook sections that job works: a card job
// leaves out the scheduled sections, a scheduled job keeps its own section and
// "Hand back when", and a message gets the whole playbook.
// ---------------------------------------------------------------------------

const builtIn = (id: string): Familiar => {
  const parsed = parseFamiliarFile(id, builtInFile(id)!)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.familiar
}

const vivi = builtIn('vivi')
const cid = builtIn('cid')
const rydia = builtIn('rydia')

const card = { kind: 'card', title: 'Fix the thing', body: 'It is broken.' } as const
const monday = {
  kind: 'schedule',
  schedule: 'mon 09:00',
  section: 'Monday hygiene',
  space: 'kleron'
} as const

describe('playbookFor', () => {
  it('leaves the scheduled sections out of a card job', () => {
    const p = playbookFor(vivi, card)
    expect(p).toContain('Vivi looks after Development')
    expect(p).toContain('### Agent To Do cards')
    expect(p).toContain('### Hand back when')
    expect(p).not.toContain('Monday hygiene')
  })

  it('a planning job works the planning section, and a card job leaves it out', () => {
    const plan = playbookFor(cid, { ...card, planning: { taskId: '01TEST' } })
    expect(plan).toContain('### Agent Planning cards')
    expect(plan).not.toContain('### Agent To Do cards')
    expect(plan).toContain('### Hand back when')

    const work = playbookFor(cid, card)
    expect(work).toContain('### Agent To Do cards')
    expect(work).not.toContain('### Agent Planning cards')
  })

  it("keeps a card job's other unscheduled sections", () => {
    const p = playbookFor(cid, card)
    expect(p).toContain('### Specs into cards')
    expect(p).not.toContain('Morning pass')
  })

  it('gives a scheduled job its own section and "Hand back when" only', () => {
    const p = playbookFor(vivi, monday)
    expect(p).toContain('Vivi looks after Development')
    expect(p).toContain('### Monday hygiene')
    expect(p).toContain('### Hand back when')
    expect(p).not.toContain('Agent To Do cards')
  })

  it('keeps only the slot that fired when there are two schedules', () => {
    const p = playbookFor(rydia, { ...monday, schedule: 'fri 16:00', section: 'Weekly digest' })
    expect(p).toContain('### Weekly digest')
    expect(p).not.toContain('Daily questions')
    expect(p).not.toContain('Grading in the thread')
  })

  it("narrows the Hub brief job to Cid's morning pass", () => {
    const p = playbookFor(cid, {
      kind: 'brief',
      schedule: 'weekdays 08:00',
      section: 'Morning pass'
    })
    expect(p).toContain('### Morning pass')
    expect(p).not.toContain('Specs into cards')
    expect(p).not.toContain('Agent To Do cards')
  })

  it('gives a message the whole playbook', () => {
    const p = playbookFor(vivi, { kind: 'message', text: 'hi' })
    expect(p).toContain('### Agent To Do cards')
    expect(p).toContain('### Monday hygiene')
  })

  it("falls back to the whole playbook when the slot's section is missing", () => {
    const p = playbookFor(vivi, { ...monday, section: 'Not a section' })
    expect(p).toContain('### Agent To Do cards')
    expect(p).toContain('### Monday hygiene')
  })

  it('drops only the card section from a schedule with no section', () => {
    const p = playbookFor(vivi, { kind: 'schedule', schedule: 'mon 09:00', space: 'kleron' })
    expect(p).toContain('### Monday hygiene')
    expect(p).not.toContain('Agent To Do cards')
  })

  it("matches section names loosely, and drops the file's own # Playbook heading", () => {
    const pip: Familiar = {
      ...vivi,
      triggers: [{ schedule: 'daily 07:00', section: 'night watch' }],
      playbook:
        '# Playbook\n\nPip watches.\n\n## Night Watch\n\nLook.\n\n## Agent To Do cards\n\nTake them.\n'
    }
    expect(playbookFor(pip, card)).toBe('Pip watches.\n\n### Agent To Do cards\n\nTake them.')
  })

  it('still says when there is no playbook', () => {
    expect(jobBrief({ ...vivi, playbook: '' }, card)).toContain('(No playbook yet.)')
  })
})

describe('jobBrief planning (WS43-12)', () => {
  it("gives a planning job the shared planning prompt with the card's id and spec", () => {
    const brief = jobBrief(cid, {
      ...card,
      planning: { taskId: '01PLAN', specRef: 'spec-x#K6' }
    })
    expect(brief).toContain('## The card to plan: Fix the thing')
    expect(brief).toContain('## Planning')
    expect(brief).toContain('Plan card `01PLAN`')
    expect(brief).toContain('`kleron_plan_propose` exactly once')
    expect(brief).toContain('`spec-x#K6`')
  })
})
