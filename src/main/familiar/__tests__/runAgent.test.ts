import { describe, expect, it } from 'vitest'
import type { MandateSchedule } from '../../../shared/familiar/types'
import { resolveRunAgent, type RunAgentInput } from '../runAgent'

const OPUS = { id: 'claude:claude-opus-5-5' }
const SONNET = { id: 'claude:claude-sonnet-5-5', effort: 'medium' as const }

const schedule: MandateSchedule = {
  timezone: 'Europe/Berlin',
  workingHours: null,
  quietPeriods: [],
  offerCatchUp: false,
  jobs: [
    {
      id: 'j1',
      kind: 'upkeep',
      templateId: 'doc-drift',
      weekdays: [5],
      times: ['16:00'],
      enabled: true,
      agent: SONNET
    },
    {
      id: 'j2',
      kind: 'upkeep',
      templateId: 'doc-drift',
      weekdays: [1],
      times: ['09:00'],
      enabled: true
    }
  ]
}

const job = (jobId: string): RunAgentInput['run']['job'] => ({
  jobId,
  templateId: 'doc-drift',
  title: 'Doc drift',
  catchUp: false,
  previousRunAt: null
})

function pick(over: Partial<RunAgentInput> = {}): ReturnType<typeof resolveRunAgent> {
  return resolveRunAgent({
    run: { trigger: 'goal', goalRef: '01X', recovery: null },
    mandate: { agent: OPUS, schedule },
    card: null,
    ...over
  })
}

describe('resolveRunAgent (WS31-26)', () => {
  it('runs Claude on its CLI default with no agent anywhere', () => {
    expect(pick({ mandate: { agent: null, schedule: null } })).toEqual({
      ok: true,
      agent: { id: 'claude', brand: 'claude' }
    })
  })

  it('takes the mandate default for a goal run whose card picks nothing', () => {
    expect(pick({ card: {} })).toEqual({
      ok: true,
      agent: { id: 'claude:claude-opus-5-5', brand: 'claude' }
    })
  })

  it("prefers the card's agent and effort, mapped from its catalog id", () => {
    expect(pick({ card: { agent: 'claude-sonnet-5.5', effort: 'high' } })).toEqual({
      ok: true,
      agent: { id: 'claude:claude-sonnet-5-5', brand: 'claude', effort: 'high' }
    })
    // An effort alone goes on the mandate's agent.
    expect(pick({ card: { effort: 'low' } })).toMatchObject({
      agent: { id: 'claude:claude-opus-5-5', effort: 'low' }
    })
  })

  it("falls back to the mandate's agent, with a note, when the card's doesn't resolve or isn't verified", () => {
    const unknown = pick({ card: { agent: 'mystery-model' } })
    expect(unknown).toMatchObject({ ok: true, agent: { id: 'claude:claude-opus-5-5' } })
    expect(unknown.ok && unknown.agent.note).toMatch(/isn't an agent Kleron knows/)

    const codex = pick({ card: { agent: 'codex-gpt-5.6' } })
    expect(codex).toMatchObject({ ok: true, agent: { id: 'claude:claude-opus-5-5' } })
    expect(codex.ok && codex.agent.note).toMatch(/openai hasn't passed a live Familiar run/)
  })

  it("puts the job's override first, and ignores the card on upkeep runs", () => {
    const run = { trigger: 'schedule' as const, goalRef: null, recovery: null, job: job('j1') }
    expect(pick({ run, card: { agent: 'claude-haiku' } })).toEqual({
      ok: true,
      agent: { ...SONNET, brand: 'claude' }
    })
    // A job without an override takes the mandate's.
    expect(pick({ run: { ...run, job: job('j2') } })).toMatchObject({ agent: OPUS })
  })

  it('keeps what the resumed run recorded, whatever the mandate says now', () => {
    const run = {
      trigger: 'resume' as const,
      goalRef: '01X',
      recovery: { agentId: 'claude:claude-sonnet-5-5', effort: 'xhigh' as const }
    }
    expect(pick({ run, card: { agent: 'claude-opus-5.5' } })).toEqual({
      ok: true,
      agent: { id: 'claude:claude-sonnet-5-5', brand: 'claude', effort: 'xhigh' }
    })
  })

  it('refuses a mandate, job or recorded agent outside the verified brands', () => {
    expect(pick({ mandate: { agent: { id: 'kiro:auto' }, schedule: null } })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^The mandate’s agent: kiro hasn't passed/)
    })
    const resumed = {
      trigger: 'resume' as const,
      goalRef: '01X',
      recovery: { agentId: 'openai:gpt-5.6' }
    }
    expect(pick({ run: resumed })).toMatchObject({ ok: false })
    // A brand the caller verified runs.
    expect(pick({ run: resumed, verified: ['claude', 'openai'] })).toMatchObject({
      ok: true,
      agent: { brand: 'openai' }
    })
  })

  it('keeps max and ultracode effort to Claude', () => {
    expect(
      pick({
        mandate: { agent: { id: 'openai:gpt-5.6', effort: 'max' }, schedule: null },
        verified: ['claude', 'openai']
      })
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/doesn't take "max"/) })
  })
})
