import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { SecurityDecision, SecurityVerdict } from '../../../shared/security/types'

const mocks = vi.hoisted(() => ({ auditDecision: vi.fn() }))
vi.mock('../auditLog', () => ({ auditDecision: mocks.auditDecision }))

import { SecurityDeniedError, SecurityGate } from '../securityGate'

type Guard = { id: string; kind: 'model.load'; check: () => SecurityVerdict | null }

const request = {
  kind: 'model.load' as const,
  subject: 'm:1b',
  origin: 'user' as const,
  facts: { state: 'external' as const }
}

function guard(check: () => SecurityVerdict | null): Guard {
  return { id: 'g1', kind: 'model.load' as const, check }
}

function restrictGuard(): Guard {
  return {
    id: 'g-restrict',
    kind: 'model.load' as const,
    check: (): SecurityVerdict => ({ effect: 'restrict', code: 'NEEDS_REVIEW', reason: 'r' })
  }
}

function denyGuard(): Guard {
  return {
    id: 'g-deny',
    kind: 'model.load' as const,
    check: (): SecurityVerdict => ({ effect: 'deny', code: 'FORBIDDEN', reason: 'no' })
  }
}

function throwGuard(): Guard {
  return {
    id: 'g-throw',
    kind: 'model.load' as const,
    check: (): SecurityVerdict | null => {
      throw new Error('boom')
    }
  }
}

describe('SecurityGate', () => {
  let audit: Mock<(decision: SecurityDecision) => void>
  let gate: SecurityGate

  beforeEach(() => {
    audit = vi.fn()
    gate = new SecurityGate(audit)
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('denies when no guard is registered', () => {
    const decision = gate.decide(request)
    expect(decision.effect).toBe('deny')
    expect(decision.code).toBe('NO_GUARD')
  })

  it('allows when the only guard returns null', () => {
    gate.register(guard(() => null))
    expect(gate.decide(request).effect).toBe('allow')
  })

  it('lets the strictest verdict win in either registration order', () => {
    const restrict = restrictGuard()
    const deny = denyGuard()
    const a = new SecurityGate(audit)
    a.register(restrict)
    a.register(deny)
    const first = a.decide(request)
    expect(first.effect).toBe('deny')
    expect(first.guard).toBe(deny.id)
    const b = new SecurityGate(audit)
    b.register(deny)
    b.register(restrict)
    const second = b.decide(request)
    expect(second.effect).toBe('deny')
    expect(second.guard).toBe(deny.id)
  })

  it('treats a throwing guard as a refusal', () => {
    gate.register(throwGuard())
    gate.register(guard(() => null))
    const decision = gate.decide(request)
    expect(decision.effect).toBe('deny')
    expect(decision.code).toBe('GUARD_FAILED')
  })

  it('throws SecurityDeniedError on deny and returns on restrict', () => {
    gate.register(denyGuard())
    try {
      gate.enforce(request)
      throw new Error('expected enforce to throw')
    } catch (err) {
      expect(err).toBeInstanceOf(SecurityDeniedError)
      expect((err as SecurityDeniedError).decision.code).toBe('FORBIDDEN')
    }
    const restricted = new SecurityGate(audit)
    restricted.register(restrictGuard())
    expect(restricted.enforce(request).effect).toBe('restrict')
  })

  it('audits on decide only', () => {
    gate.register(guard(() => null))
    gate.decide(request)
    expect(audit).toHaveBeenCalledTimes(1)
    gate.preview(request)
    gate.preview(request)
    expect(audit).toHaveBeenCalledTimes(1)
  })

  it('refuses duplicate guard ids', () => {
    gate.register(guard(() => null))
    expect(() => gate.register(guard(() => null))).toThrow()
  })
})
