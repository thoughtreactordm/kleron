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

const pip = builtIn('pip')
const orin = builtIn('orin')
const sage = builtIn('sage')

const card = { kind: 'card', title: 'Fix the thing', body: 'It is broken.' } as const
const monday = {
  kind: 'schedule',
  schedule: 'mon 09:00',
  section: 'Monday hygiene',
  space: 'kleron'
} as const

describe('playbookFor', () => {
  it('leaves the scheduled sections out of a card job', () => {
    const p = playbookFor(pip, card)
    expect(p).toContain('Pip looks after Development')
    expect(p).toContain('### Agent To Do cards')
    expect(p).toContain('### Hand back when')
    expect(p).not.toContain('Monday hygiene')
  })

  it("keeps a card job's other unscheduled sections", () => {
    const p = playbookFor(orin, card)
    expect(p).toContain('### Specs into cards')
    expect(p).not.toContain('Morning pass')
  })

  it('gives a scheduled job its own section and "Hand back when" only', () => {
    const p = playbookFor(pip, monday)
    expect(p).toContain('Pip looks after Development')
    expect(p).toContain('### Monday hygiene')
    expect(p).toContain('### Hand back when')
    expect(p).not.toContain('Agent To Do cards')
  })

  it('keeps only the slot that fired when there are two schedules', () => {
    const p = playbookFor(sage, { ...monday, schedule: 'fri 16:00', section: 'Weekly digest' })
    expect(p).toContain('### Weekly digest')
    expect(p).not.toContain('Daily questions')
    expect(p).not.toContain('Grading in the thread')
  })

  it("narrows the Hub brief job to Orin's morning pass", () => {
    const p = playbookFor(orin, {
      kind: 'brief',
      schedule: 'weekdays 08:00',
      section: 'Morning pass'
    })
    expect(p).toContain('### Morning pass')
    expect(p).not.toContain('Specs into cards')
    expect(p).not.toContain('Agent To Do cards')
  })

  it('gives a message the whole playbook', () => {
    const p = playbookFor(pip, { kind: 'message', text: 'hi' })
    expect(p).toContain('### Agent To Do cards')
    expect(p).toContain('### Monday hygiene')
  })

  it("falls back to the whole playbook when the slot's section is missing", () => {
    const p = playbookFor(pip, { ...monday, section: 'Not a section' })
    expect(p).toContain('### Agent To Do cards')
    expect(p).toContain('### Monday hygiene')
  })

  it('drops only the card section from a schedule with no section', () => {
    const p = playbookFor(pip, { kind: 'schedule', schedule: 'mon 09:00', space: 'kleron' })
    expect(p).toContain('### Monday hygiene')
    expect(p).not.toContain('Agent To Do cards')
  })

  it("matches section names loosely, and drops the file's own # Playbook heading", () => {
    const custom: Familiar = {
      ...pip,
      triggers: [{ schedule: 'daily 07:00', section: 'night watch' }],
      playbook:
        '# Playbook\n\nPip watches.\n\n## Night Watch\n\nLook.\n\n## Agent To Do cards\n\nTake them.\n'
    }
    expect(playbookFor(custom, card)).toBe('Pip watches.\n\n### Agent To Do cards\n\nTake them.')
  })

  it('still says when there is no playbook', () => {
    expect(jobBrief({ ...pip, playbook: '' }, card)).toContain('(No playbook yet.)')
  })
})

describe('Checks-first prompts (SH2)', () => {
  it('omits manual check-running instructions from the shipped Pip playbook', () => {
    expect(pip.playbook).not.toContain("run the\nproject's checks")
    expect(pip.playbook).not.toContain('A check fails twice for the same reason.')
  })

  it('adds the Checks-first rule to card briefs when hasChecks is true and omits it when absent', () => {
    const withChecks = jobBrief(pip, { ...card, hasChecks: true })
    expect(withChecks).toContain('.kleron/checks.json')
    expect(withChecks).toContain('enters In Review')

    const withBase = jobBrief(pip, { ...card, base: 'ws52/integration', hasChecks: true })
    expect(withBase).toContain('.kleron/checks.json')

    const withoutChecks = jobBrief(pip, card)
    expect(withoutChecks).not.toContain('.kleron/checks.json')

    const readOnly = jobBrief(sage, { ...card, hasChecks: true })
    expect(readOnly).not.toContain('.kleron/checks.json')
  })
})

describe('Conversational voice prompt rules (WS60-1, FP1)', () => {
  it('instructs code jobs (with or without base) to reply in teammate prose without report banners', () => {
    for (const brief of [
      jobBrief(pip, card),
      jobBrief(pip, { ...card, base: 'ws60/integration' })
    ]) {
      expect(brief).toContain('first-person prose')
      expect(brief).toContain('`# Summary`')
      expect(brief).toContain('`Status: Done`')
      expect(brief).toContain('repeating card titles verbatim')
      expect(brief).not.toContain("End with a short report: what you did, and what's left.")
    }
  })

  it('instructs read-only and Hub brief jobs to use conversational teammate prose', () => {
    const readOnly = jobBrief(sage, {
      kind: 'schedule',
      schedule: 'weekdays 12:30',
      section: 'Daily questions',
      space: 'Kleron'
    })
    expect(readOnly).toContain('Your last message is what the owner sees')
    expect(readOnly).toContain('first-person prose')
    expect(readOnly).toContain('`# Summary`')
    expect(readOnly).toContain('short note to a teammate')

    const hub = jobBrief(orin, {
      kind: 'brief',
      schedule: 'weekdays 08:00',
      section: 'Morning pass'
    })
    expect(hub).toContain('first-person prose')
    expect(hub).toContain('`Status: Done`')
    expect(hub).toContain('one short conversational line')
  })
})
