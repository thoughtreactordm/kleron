import { describe, expect, it, vi } from 'vitest'
import type { Directive, ProjectAccess, Run } from '../../../shared/familiar/types'
import { untrustedRequest } from '../../../shared/familiar/types'
import { DecisionError, DecisionUnavailableError } from '../../services/decision/types'
import {
  directiveFromAnswers,
  directiveQuestion,
  fileByJev,
  filingState
} from '../directiveQuestions'
import {
  filingCandidates,
  matchesRules,
  noBroaderThan,
  requestRefilable,
  ruleMatch,
  ruleReason
} from '../filing'

const access: ProjectAccess = {
  id: 'mA',
  name: 'Kleron',
  kind: 'project',
  projectRoot: '/projA',
  status: 'active',
  allowance: { runsPerDay: 5, runTimeoutMinutes: 10, dailyCapUsd: 1 },
  agent: null,
  routingProfile: null,
  tierOverrides: {},
  channels: [],
  checks: [],
  approvedAt: 1,
  createdAt: 1,
  updatedAt: 1
}

function directive(id: string, over: Partial<Directive> = {}): Directive {
  return {
    id,
    accessId: 'mA',
    name: id,
    purpose: '',
    body: '',
    status: 'live',
    isDefault: false,
    approvedAt: null,
    createdAt: 1,
    updatedAt: 1,
    ...over
  }
}

const sidekick = directive('dSide', {
  name: 'Sidekick',
  isDefault: true,
  tierOverrides: { 'pm-write': 'ask' }
})
const research = directive('dResearch', {
  name: 'Research',
  purpose: 'Digs into questions and writes up what it finds',
  match: { sources: ['chat'] }
})
const triage = directive('dTriage', {
  name: 'Card triage',
  purpose: 'Sorts new cards',
  match: { labels: ['triage'] },
  tierOverrides: { 'pm-write': 'ask', 'worktree-write': 'never' }
})

describe('filing: match rules (§4.4 step 3)', () => {
  it('needs every rule a directive sets, and matches nothing when it sets none', () => {
    expect(matchesRules(undefined, { source: 'tell' })).toBe(false)
    expect(matchesRules({ labels: [] }, { source: 'tell', labels: ['x'] })).toBe(false)
    expect(matchesRules({ labels: ['Triage'] }, { source: 'tell', labels: ['triage'] })).toBe(true)
    expect(matchesRules({ labels: ['triage'] }, { source: 'tell' })).toBe(false)
    expect(matchesRules({ workstreams: ['WS31'] }, { source: 'ui', workstream: 'ws31' })).toBe(true)
    expect(
      matchesRules({ labels: ['triage'], sources: ['ui'] }, { source: 'tell', labels: ['triage'] })
    ).toBe(false)
  })

  it('files by rule only when exactly one directive matches', () => {
    const all = [sidekick, research, triage]
    expect(ruleMatch(all, { source: 'chat' })?.id).toBe('dResearch')
    expect(ruleMatch(all, { source: 'tell' })).toBeNull()
    expect(ruleMatch(all, { source: 'chat', labels: ['triage'] })).toBeNull()
    expect(ruleReason(triage.match, { source: 'tell', labels: ['triage'] })).toBe(
      'Matched label triage'
    )
  })
})

describe('filing: untrusted requests (§4.4, open question 4)', () => {
  it('treats only a chat agent’s hand-off as untrusted, whatever yours pin', () => {
    expect(untrustedRequest({ source: 'chat' })).toBe(true)
    expect(untrustedRequest({ source: 'tell' })).toBe(false)
    expect(untrustedRequest({ source: 'ui' })).toBe(false)
    expect(untrustedRequest({ source: 'schedule' })).toBe(false)
    const pinned = { context: [{ type: 'file' as const, title: 'a.md' }] }
    expect(untrustedRequest({ source: 'tell', ...pinned })).toBe(false)
    expect(untrustedRequest({ source: 'ui', ...pinned })).toBe(false)
  })

  it('files a pinned Tell by rule into a broader directive, but caps a chat hand-off', () => {
    // A workstream owner with worktree writes: broader than Sidekick.
    const owner = directive('dOwner', { name: 'WS31 owner', match: { workstreams: ['WS31'] } })
    const all = [sidekick, owner, triage]
    const facts = { workstream: 'WS31' }
    const tell = filingCandidates(access, all, sidekick, untrustedRequest({ source: 'tell' }))
    expect(ruleMatch(tell, { source: 'tell', ...facts })?.id).toBe('dOwner')
    const chat = filingCandidates(access, all, sidekick, untrustedRequest({ source: 'chat' }))
    expect(chat.map((d) => d.id)).not.toContain('dOwner')
    expect(ruleMatch(chat, { source: 'chat', ...facts })).toBeNull()
  })

  it('auto-files an untrusted request only into directives no broader than the default', () => {
    // Research leaves pm-write at the ceiling's auto-report: broader than Sidekick's ask.
    expect(noBroaderThan(access, research, sidekick)).toBe(false)
    expect(noBroaderThan(access, triage, sidekick)).toBe(true)
    const all = [sidekick, research, triage, directive('dDraft', { status: 'draft' })]
    expect(filingCandidates(access, all, sidekick, false).map((d) => d.id)).toEqual([
      'dSide',
      'dResearch',
      'dTriage'
    ])
    expect(filingCandidates(access, all, sidekick, true).map((d) => d.id)).toEqual([
      'dSide',
      'dTriage'
    ])
  })

  it('reads tiers through the access ceiling', () => {
    const tight = { ...access, tierOverrides: { 'pm-write': 'ask' as const } }
    expect(noBroaderThan(tight, research, sidekick)).toBe(true)
  })
})

describe('filing: re-file window', () => {
  const run = (over: Partial<Run>): Run =>
    ({ id: 'r', startedAt: null, recovery: null, ...over }) as Run

  it('stays open while only its supervisor turns have started', () => {
    const turn = run({ startedAt: 5, recovery: { supervise: { text: 'x' } } })
    expect(requestRefilable([turn, run({ id: 'q' })])).toBe(true)
    expect(requestRefilable([turn, run({ id: 'w', startedAt: 9 })])).toBe(false)
  })
})

describe('directiveQuestions: Jev (§4.4 step 4)', () => {
  it('asks one choice question keyed by unique names, purposes as criteria', () => {
    const twin = directive('dTwin', { name: 'Research', purpose: 'Another one' })
    const { questions, keys } = directiveQuestion([sidekick, research, twin])
    expect(questions.directive).toMatchObject({
      type: 'choice',
      criteria: {
        Sidekick: 'General requests that fit none of the other options',
        Research: 'Digs into questions and writes up what it finds',
        'Research (2)': 'Another one'
      }
    })
    expect(keys.get('Research (2)')).toBe('dTwin')
  })

  it('states the request and pin titles and types, never their contents', () => {
    const state = filingState('Look into CRDTs', [{ type: 'file', title: 'notes.md' }])
    expect(state).toContain('Look into CRDTs')
    expect(state).toContain('- file: notes.md')
  })

  it('maps a choice back to its directive, and refuses an unknown one', () => {
    const { keys } = directiveQuestion([sidekick, research])
    expect(
      directiveFromAnswers(
        { directive: { type: 'choice', choice: 'Research', confidence: 0.8 } },
        keys
      )
    ).toEqual({ directiveId: 'dResearch', confidence: 0.8 })
    expect(
      directiveFromAnswers({ directive: { type: 'choice', choice: 'Nope', confidence: 0.8 } }, keys)
    ).toBeNull()
  })

  it('passes the timeout, and turns a confident pick into a filing', async () => {
    const decide = vi.fn(async () => ({
      answers: { directive: { type: 'choice' as const, choice: 'Research', confidence: 0.92 } },
      transport: 'vercel-gateway' as const,
      model: 'jev-latest',
      durationMs: 40
    }))
    await expect(
      fileByJev(decide, {
        text: 'Research CRDTs',
        candidates: [sidekick, research],
        timeoutMs: 8000
      })
    ).resolves.toEqual({ directiveId: 'dResearch', confidence: 0.92, transport: 'vercel-gateway' })
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 8000 }))
  })

  it('falls back with a reason below 0.6, when unavailable, and on failure', async () => {
    const unsure = vi.fn(async () => ({
      answers: { directive: { type: 'choice' as const, choice: 'Research', confidence: 0.4 } },
      transport: 'typesafe' as const,
      model: 'jev-latest',
      durationMs: 40
    }))
    const input = { text: 'x', candidates: [sidekick, research], timeoutMs: 8000 }
    await expect(fileByJev(unsure, input)).resolves.toEqual({
      reason: "Jev wasn't sure (0.40)",
      confidence: 0.4,
      transport: 'typesafe'
    })
    await expect(
      fileByJev(() => Promise.reject(new DecisionUnavailableError([])), input)
    ).resolves.toEqual({ reason: 'Jev is unavailable' })
    await expect(
      fileByJev(() => Promise.reject(new DecisionError('aborted', 'stop')), input)
    ).resolves.toEqual({ reason: 'Jev took too long' })
    await expect(fileByJev(() => Promise.reject(new Error('boom')), input)).resolves.toEqual({
      reason: 'Jev failed: boom'
    })
  })
})
