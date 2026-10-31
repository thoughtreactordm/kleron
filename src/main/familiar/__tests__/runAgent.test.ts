import { describe, expect, it } from 'vitest'
import type {
  AgentChoice,
  Directive,
  DirectiveSchedule,
  UpkeepJob,
  ProjectAccess,
  RunScope
} from '../../../shared/familiar/types'
import { resolveRunAgent, type RunAgentInput } from '../runAgent'

/** A run scope with only what agent resolution reads: the agent and the directive's schedule. */
const scope = (agent: AgentChoice | null, jobs: DirectiveSchedule | null): RunScope => ({
  access: { agent } as ProjectAccess,
  directive: { schedule: jobs } as Directive
})

const OPUS = { id: 'claude:claude-opus-5-5' }
const SONNET = { id: 'claude:claude-sonnet-5-5', effort: 'medium' as const }

const schedule: DirectiveSchedule = {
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
    work: scope(OPUS, schedule),
    card: null,
    ...over
  })
}

describe('resolveRunAgent (WS31-26)', () => {
  it('runs Claude on its CLI default with no agent anywhere', () => {
    expect(pick({ work: scope(null, null) })).toEqual({
      ok: true,
      agent: { id: 'claude', brand: 'claude' }
    })
  })

  it("takes the directive's default for a goal run whose card picks nothing", () => {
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
    // An effort alone goes on the directive's agent.
    expect(pick({ card: { effort: 'low' } })).toMatchObject({
      agent: { id: 'claude:claude-opus-5-5', effort: 'low' }
    })
  })

  it("falls back to the directive's agent, with a note, when the card's doesn't resolve or isn't verified", () => {
    const unknown = pick({ card: { agent: 'mystery-model' } })
    expect(unknown).toMatchObject({ ok: true, agent: { id: 'claude:claude-opus-5-5' } })
    expect('agent' in unknown && unknown.agent.note).toMatch(/isn't an agent Kleron knows/)

    const codex = pick({ card: { agent: 'codex-gpt-5.6' } })
    expect(codex).toMatchObject({ ok: true, agent: { id: 'claude:claude-opus-5-5' } })
    expect('agent' in codex && codex.agent.note).toMatch(/openai hasn't passed a live Familiar run/)
  })

  it("puts the job's override first, and ignores the card on upkeep runs", () => {
    const run = { trigger: 'schedule' as const, goalRef: null, recovery: null, job: job('j1') }
    expect(pick({ run, card: { agent: 'claude-haiku' } })).toEqual({
      ok: true,
      agent: { ...SONNET, brand: 'claude' }
    })
    // A job without an override takes the directive's.
    expect(pick({ run: { ...run, job: job('j2') } })).toMatchObject({ agent: OPUS })
  })

  it('keeps what the resumed run recorded, whatever the directive says now', () => {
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

  it('refuses a directive, job or recorded agent outside the verified brands', () => {
    expect(pick({ work: scope({ id: 'kimi:kimi-k2' }, null) })).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^The directive’s agent: kimi hasn't passed/)
    })
    // Kiro, Cursor, Ollama and OpenRouter passed their live runs (WS31-81..83).
    expect(pick({ work: scope({ id: 'ollama:qwen3:8b' }, null) })).toMatchObject({
      ok: true,
      agent: { id: 'ollama:qwen3:8b', brand: 'ollama' }
    })
    expect(pick({ work: scope({ id: 'kiro:auto' }, null) })).toMatchObject({
      ok: true,
      agent: { id: 'kiro:auto', brand: 'kiro' }
    })
    expect(pick({ work: scope({ id: 'cursor:auto' }, null) })).toMatchObject({
      ok: true,
      agent: { id: 'cursor:auto', brand: 'cursor' }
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
        work: scope({ id: 'openai:gpt-5.6', effort: 'max' }, null),
        verified: ['claude', 'openai']
      })
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/doesn't take "max"/) })
  })
})

describe('resolveRunAgent: route through the profile (WS31-27)', () => {
  const ROUTE = { id: 'route', effort: 'high' as const }

  it('asks for a route when the directive routes, with its effort and the Claude default as fallback', () => {
    expect(pick({ work: scope(ROUTE, schedule) })).toEqual({
      ok: true,
      route: { effort: 'high', fallback: { id: 'claude' } }
    })
  })

  it("lets a card's own agent beat a routed directive, and puts a card's effort on the route", () => {
    const work = scope(ROUTE, schedule)
    expect(pick({ work, card: { agent: 'claude-haiku' } })).toMatchObject({
      ok: true,
      agent: { id: 'claude:claude-haiku' }
    })
    expect(pick({ work, card: { effort: 'low' } })).toEqual({
      ok: true,
      route: { effort: 'low', fallback: { id: 'claude' } }
    })
    // A card agent that won't run still routes, with the note.
    const passed = pick({ work, card: { agent: 'codex-gpt-5.6' } })
    expect(passed).toMatchObject({ ok: true, route: { fallback: { id: 'claude' } } })
    expect('route' in passed && passed.route.note).toMatch(/Passed over the card's choice/)
  })

  it("routes a job set to route, falling back to the directive's fixed agent", () => {
    const routedJobs: DirectiveSchedule = {
      ...schedule,
      jobs: [{ ...(schedule.jobs[0] as UpkeepJob), agent: { id: 'route' } }]
    }
    const run = { trigger: 'schedule' as const, goalRef: null, recovery: null, job: job('j1') }
    expect(pick({ run, work: scope(OPUS, routedJobs) })).toEqual({
      ok: true,
      route: { fallback: OPUS }
    })
  })

  it('keeps the recorded model on a resume, never routing again', () => {
    const run = {
      trigger: 'resume' as const,
      goalRef: '01X',
      recovery: { agentId: 'claude:sonnet' },
      job: undefined
    }
    expect(pick({ run, work: scope(ROUTE, schedule) })).toMatchObject({
      ok: true,
      agent: { id: 'claude:sonnet' }
    })
  })
})
