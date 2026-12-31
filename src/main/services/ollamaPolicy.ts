// ollamaPolicy - asks the security gate about one local model, with facts from the ledger.
import { isDigestReference } from '../../shared/catalog/modelName'
import type { LedgerEntry, LedgerTrust } from '../../shared/catalog/types'
import type { ModelTrustState, SecurityOrigin, SecurityRequest } from '../../shared/security/types'
import '../security/ollamaGuards'
import { securityGate } from '../security/securityGate'
import { ollamaLedger } from './OllamaLedgerService'
import { blockedReason } from './ollamaYankVerify'

export function trustStateOf(model: string): ModelTrustState {
  if (!ollamaLedger.isReadable()) return 'unreadable'
  const entry = ollamaLedger.get(model)
  const digest = entry ? entry.digest : ollamaLedger.seenDigest(model)
  if (blockedReason(model, digest)) return 'blocked'
  if (entry) return entry.trust
  if (ollamaLedger.wasStopped(model)) return 'quarantined'
  // The ledger goes by name, so a digest could load a quarantined model unnoticed.
  return isDigestReference(model) && digest === undefined ? 'quarantined' : 'external'
}

function loadRequest(model: string, origin: SecurityOrigin): SecurityRequest<'model.load'> {
  return { kind: 'model.load', subject: model, origin, facts: { state: trustStateOf(model) } }
}

/** Throws `SecurityDeniedError`. Called before every request that would load the model. */
export function assertModelLoadable(model: string, origin: SecurityOrigin = 'user'): void {
  securityGate.enforce(loadRequest(model, origin))
}

/** For a model the user agreed to download and measure: it may answer while still quarantined. */
export function assertModelEvaluable(model: string): void {
  const facts = { state: trustStateOf(model), agreedEvaluation: true }
  securityGate.enforce({ kind: 'model.load', subject: model, origin: 'user', facts })
}

/** The same answer for lists and menus, without a line in the audit log. */
export function isModelLoadable(model: string): boolean {
  return securityGate.preview(loadRequest(model, 'system')).effect === 'allow'
}

export function modelToolsAllowed(model: string): boolean {
  const facts = { state: trustStateOf(model) }
  const request = { kind: 'model.tools' as const, subject: model, origin: 'agent' as const, facts }
  return securityGate.decide(request).effect === 'allow'
}

/** The same answer for lists and menus, without a line in the audit log. */
export function canUseTools(model: string): boolean {
  const facts = { state: trustStateOf(model) }
  const request = { kind: 'model.tools' as const, subject: model, origin: 'system' as const, facts }
  return securityGate.preview(request).effect === 'allow'
}

/** `digest` is the one the user was shown, so a model that moved since can't be trusted by mistake. */
export function setModelTrust(
  model: string,
  trust: LedgerTrust,
  digest: string | undefined,
  origin: SecurityOrigin = 'user'
): LedgerEntry {
  const entry = ollamaLedger.get(model)
  securityGate.enforce({
    kind: 'model.trust',
    subject: model,
    origin,
    facts: {
      requested: trust,
      state: trustStateOf(model),
      digestMatches:
        !ollamaLedger.isPulling(model) && entry?.digest !== undefined && entry.digest === digest
    }
  })
  return ollamaLedger.setTrust(model, trust, new Date().toISOString())
}

export type DeleteConsent = { reason: 'user-click' } | { reason: 'evaluation'; agreed: boolean }

export function assertModelDeletable(model: string, consent: DeleteConsent): void {
  securityGate.enforce({
    kind: 'model.delete',
    subject: model,
    origin: consent.reason === 'user-click' ? 'user' : 'system',
    facts: {
      reason: consent.reason,
      managed: ollamaLedger.isManaged(model),
      agreed: consent.reason === 'user-click' || consent.agreed
    }
  })
}
