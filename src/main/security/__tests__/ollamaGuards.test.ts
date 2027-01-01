import { describe, expect, it, vi } from 'vitest'
import type {
  ModelPullFacts,
  ModelTrustState,
  SecurityDecision,
  SecurityOrigin,
  SecurityRequest
} from '../../../shared/security/types'

vi.mock('../auditLog', () => ({ appendAudit: vi.fn(), auditDecision: vi.fn() }))

import { daemonIsPatched, registerOllamaGuards } from '../ollamaGuards'
import { SecurityGate } from '../securityGate'

const gate = new SecurityGate(vi.fn())
registerOllamaGuards(gate)

function outcome(decision: SecurityDecision): string {
  return `${decision.effect}/${decision.code}`
}

const target = { subject: 'm:1b', origin: 'user' as SecurityOrigin }

describe('daemonIsPatched', () => {
  it.each([
    ['0.35.0', true],
    ['0.40.25', true],
    ['1.0.0', true],
    ['v0.36.1', true],
    ['0.34.9', false],
    ['0.35.0-rc1', false],
    ['dev', false],
    ['', false]
  ])('says %s is patched: %s', (version, expected) => {
    expect(daemonIsPatched(version)).toBe(expected)
  })
})

describe('model.pull', () => {
  const clean: ModelPullFacts = { ledgerReadable: true, daemonVersion: '0.40.0' }
  const pull = (facts: Partial<ModelPullFacts>): string =>
    outcome(gate.preview({ ...target, kind: 'model.pull', facts: { ...clean, ...facts } }))

  it('allows a clean pull', () => {
    expect(pull({})).toBe('allow/OK')
  })

  it.each<[Partial<ModelPullFacts>, string]>([
    [{ nameError: 'bad' }, 'INVALID_NAME'],
    [{ blockedReason: 'bad' }, 'BLOCKED_MODEL'],
    [{ ledgerReadable: false }, 'LEDGER_UNREADABLE'],
    [{ daemonVersion: null }, 'DAEMON_TOO_OLD'],
    [{ daemonVersion: '0.30.0' }, 'DAEMON_TOO_OLD'],
    [{ disk: { ok: false, code: 'UNDER_RESERVE', reason: 'x' } }, 'UNDER_RESERVE']
  ])('refuses %o with %s', (facts, code) => {
    expect(pull(facts)).toBe(`deny/${code}`)
  })

  it('a user version override lifts only the version refusal', () => {
    expect(pull({ daemonVersion: '0.30.0', versionOverride: true })).toBe('allow/OK')
    expect(pull({ daemonVersion: null, versionOverride: true })).toBe('allow/OK')
  })

  it('an agent can never override the version check', () => {
    const outcomeOf = outcome(
      gate.preview({
        subject: 'm:1b',
        origin: 'agent',
        kind: 'model.pull',
        facts: { ...clean, daemonVersion: '0.30.0', versionOverride: true }
      })
    )
    expect(outcomeOf).toBe('deny/DAEMON_TOO_OLD')
  })

  it('the override does not lift any other refusal', () => {
    expect(pull({ daemonVersion: '0.30.0', versionOverride: true, blockedReason: 'bad' })).toBe(
      'deny/BLOCKED_MODEL'
    )
    expect(
      pull({
        daemonVersion: '0.30.0',
        versionOverride: true,
        ledgerReadable: false
      })
    ).toBe('deny/LEDGER_UNREADABLE')
    expect(
      pull({
        daemonVersion: '0.30.0',
        versionOverride: true,
        disk: { ok: false, code: 'UNDER_RESERVE', reason: 'x' }
      })
    ).toBe('deny/UNDER_RESERVE')
  })
})

describe('model.load and model.tools', () => {
  it.each<[ModelTrustState, string, string]>([
    ['external', 'allow/OK', 'allow/OK'],
    ['tools', 'allow/OK', 'allow/OK'],
    ['load-only', 'allow/OK', 'restrict/NO_TOOLS'],
    ['quarantined', 'deny/QUARANTINED', 'deny/QUARANTINED'],
    ['blocked', 'deny/BLOCKED_MODEL', 'deny/QUARANTINED'],
    ['unreadable', 'deny/LEDGER_UNREADABLE', 'deny/QUARANTINED']
  ])('%s: load %s, tools %s', (state, load, tools) => {
    const facts = { state }
    expect(outcome(gate.preview({ ...target, kind: 'model.load', facts }))).toBe(load)
    expect(outcome(gate.preview({ ...target, kind: 'model.tools', facts }))).toBe(tools)
  })
})

describe('model.trust', () => {
  type Facts = SecurityRequest<'model.trust'>['facts']
  const review: Facts = { requested: 'tools', state: 'quarantined', digestMatches: true }
  const trust = (facts: Partial<Facts>, origin: SecurityOrigin = 'user'): string =>
    outcome(
      gate.preview({ ...target, origin, kind: 'model.trust', facts: { ...review, ...facts } })
    )

  it('allows the user to trust the version they reviewed', () => {
    expect(trust({})).toBe('allow/OK')
  })

  it('always allows putting a model back in quarantine', () => {
    expect(trust({ requested: 'quarantined', state: 'tools', digestMatches: false })).toBe(
      'allow/OK'
    )
  })

  it.each<[Partial<Facts>, SecurityOrigin, string]>([
    [{ digestMatches: false }, 'user', 'DIGEST_CHANGED'],
    [{}, 'agent', 'USER_ONLY'],
    [{ state: 'external' }, 'user', 'NOT_MANAGED'],
    [{ state: 'blocked' }, 'user', 'BLOCKED_MODEL'],
    [{ state: 'unreadable' }, 'user', 'LEDGER_UNREADABLE']
  ])('refuses %o from %s with %s', (facts, origin, code) => {
    expect(trust(facts, origin)).toBe(`deny/${code}`)
  })
})

describe('model.delete', () => {
  type Facts = SecurityRequest<'model.delete'>['facts']
  const remove = (facts: Facts, origin: SecurityOrigin): string =>
    outcome(gate.preview({ ...target, origin, kind: 'model.delete', facts }))

  it.each<[Facts, SecurityOrigin, string]>([
    [{ reason: 'user-click', managed: false, agreed: true }, 'user', 'allow/OK'],
    [{ reason: 'evaluation', managed: true, agreed: true }, 'system', 'allow/OK'],
    [{ reason: 'evaluation', managed: false, agreed: true }, 'system', 'deny/NOT_MANAGED'],
    [{ reason: 'evaluation', managed: true, agreed: false }, 'system', 'deny/NO_CONSENT'],
    [{ reason: 'user-click', managed: true, agreed: true }, 'agent', 'deny/USER_ONLY']
  ])('%o from %s: %s', (facts, origin, expected) => {
    expect(remove(facts, origin)).toBe(expected)
  })
})
