// security/securityGate - the one decision point for risky actions.
// Rules: the strictest verdict wins, a guard that throws is a refusal, and an
// action kind that no guard covers is refused.
import type {
  SecurityActionKind,
  SecurityDecision,
  SecurityEffect,
  SecurityGuard,
  SecurityRequest,
  SecurityVerdict
} from '../../shared/security/types'
import { auditDecision } from './auditLog'

const RANK: Record<SecurityEffect, number> = { allow: 0, restrict: 1, deny: 2 }

export class SecurityDeniedError extends Error {
  constructor(readonly decision: SecurityDecision) {
    super(decision.remedy ? `${decision.reason} ${decision.remedy}` : decision.reason)
    this.name = 'SecurityDeniedError'
  }
}

export class SecurityGate {
  private readonly guards = new Map<SecurityActionKind, SecurityGuard[]>()

  constructor(private readonly audit: (decision: SecurityDecision) => void = auditDecision) {}

  register<K extends SecurityActionKind>(guard: SecurityGuard<K>): void {
    const list = this.guards.get(guard.kind) ?? []
    if (list.some((g) => g.id === guard.id)) {
      throw new Error(`Security guard '${guard.id}' is already registered`)
    }
    this.guards.set(guard.kind, [...list, guard as unknown as SecurityGuard])
  }

  /** Decide without recording, for previews that change nothing. */
  preview<K extends SecurityActionKind>(request: SecurityRequest<K>): SecurityDecision {
    const base = { kind: request.kind, subject: request.subject, origin: request.origin }
    const guards = this.guards.get(request.kind) ?? []
    if (guards.length === 0) {
      return {
        ...base,
        guard: 'gate',
        effect: 'deny',
        code: 'NO_GUARD',
        reason: `Kleron has no security rule for '${request.kind}', so it was refused.`
      }
    }
    let worst: SecurityDecision = {
      ...base,
      guard: 'gate',
      effect: 'allow',
      code: 'OK',
      reason: ''
    }
    for (const guard of guards) {
      const verdict = runGuard(guard, request)
      if (verdict && RANK[verdict.effect] > RANK[worst.effect]) {
        worst = { ...base, ...verdict, guard: guard.id }
      }
    }
    return worst
  }

  decide<K extends SecurityActionKind>(request: SecurityRequest<K>): SecurityDecision {
    const decision = this.preview(request)
    this.audit(decision)
    return decision
  }

  /** Decide and throw `SecurityDeniedError` on a refusal. A restriction is returned, not thrown. */
  enforce<K extends SecurityActionKind>(request: SecurityRequest<K>): SecurityDecision {
    const decision = this.decide(request)
    if (decision.effect === 'deny') throw new SecurityDeniedError(decision)
    return decision
  }
}

function runGuard(guard: SecurityGuard, request: SecurityRequest): SecurityVerdict | null {
  try {
    return guard.check(request)
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return {
      effect: 'deny',
      code: 'GUARD_FAILED',
      reason: `A Kleron security check failed, so this was refused (${detail}).`
    }
  }
}

export const securityGate = new SecurityGate()
