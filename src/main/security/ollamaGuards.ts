// security/ollamaGuards - the rules for pulling, loading, trusting and deleting local models.
import type { SecurityVerdict } from '../../shared/security/types'
import { securityGate, type SecurityGate } from './securityGate'

/** Older daemons could be tricked into writing files outside their model folder. */
export const MIN_DAEMON_VERSION = '0.35.0'

const REVIEW = 'Review it in Settings → Local Models → Catalog.'
const LEDGER_REMEDY = "Restore or remove ledger.json in Kleron's ollama-catalog data folder."

function deny(code: string, reason: string, remedy?: string): SecurityVerdict {
  return { effect: 'deny', code, reason, ...(remedy && { remedy }) }
}

function parseVersion(version: string): number[] | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version.trim())
  return match ? match.slice(1).map(Number) : null
}

/** A pre-release of the floor itself counts as older. An unreadable version is never new enough. */
export function daemonIsPatched(version: string): boolean {
  const have = parseVersion(version)
  const floor = parseVersion(MIN_DAEMON_VERSION)
  if (!have || !floor) return false
  for (let i = 0; i < floor.length; i++) {
    if (have[i] !== floor[i]) return have[i] > floor[i]
  }
  return !version.includes('-')
}

const LEDGER_UNREADABLE = deny(
  'LEDGER_UNREADABLE',
  "Kleron can't read its record of which local models you trust, so it won't use any.",
  LEDGER_REMEDY
)

export function registerOllamaGuards(gate: SecurityGate): void {
  gate.register({
    id: 'ollama-pull',
    kind: 'model.pull',
    check: ({ facts, origin }) => {
      if (facts.nameError) return deny('INVALID_NAME', facts.nameError)
      if (facts.blockedReason) {
        return deny('BLOCKED_MODEL', `Kleron blocks this model: ${facts.blockedReason}`)
      }
      if (!facts.ledgerReadable) return LEDGER_UNREADABLE
      const versionOverridden = facts.versionOverride === true && origin === 'user'
      if (facts.daemonVersion === null && !versionOverridden) {
        return deny(
          'DAEMON_TOO_OLD',
          "Kleron couldn't read your Ollama version, so it won't download a model.",
          'Update Ollama, then try again.'
        )
      }
      if (
        facts.daemonVersion !== undefined &&
        facts.daemonVersion !== null &&
        !versionOverridden &&
        !daemonIsPatched(facts.daemonVersion)
      ) {
        return deny(
          'DAEMON_TOO_OLD',
          `Ollama ${facts.daemonVersion} has a known security problem with downloads.`,
          `Update to ${MIN_DAEMON_VERSION} or newer, then try again.`
        )
      }
      if (facts.disk && !facts.disk.ok) {
        return deny(
          facts.disk.code ?? 'OVER_BUDGET',
          facts.disk.reason ?? 'This is over your disk limit.',
          'Remove a model or change the limit in Settings → Local Models → Catalog.'
        )
      }
      return null
    }
  })
  gate.register({
    id: 'ollama-load',
    kind: 'model.load',
    check: ({ facts, subject, origin }) => {
      if (facts.state === 'unreadable') return LEDGER_UNREADABLE
      if (facts.state === 'blocked') {
        return deny(
          'BLOCKED_MODEL',
          `Kleron blocks ${subject}.`,
          'Delete it and pick another model.'
        )
      }
      const measuring = facts.agreedEvaluation === true && origin === 'user'
      if (facts.state === 'quarantined' && !measuring) {
        return deny('QUARANTINED', `${subject} is quarantined until you review it.`, REVIEW)
      }
      return null
    }
  })
  gate.register({
    id: 'ollama-tools',
    kind: 'model.tools',
    check: ({ facts, subject }) => {
      if (facts.state === 'external' || facts.state === 'tools') return null
      if (facts.state === 'load-only') {
        return {
          effect: 'restrict',
          code: 'NO_TOOLS',
          reason: `You allowed ${subject} to chat, but not to use tools.`,
          remedy: REVIEW
        }
      }
      return deny('QUARANTINED', `${subject} can't use tools until you review it.`, REVIEW)
    }
  })
  gate.register({
    id: 'ollama-trust',
    kind: 'model.trust',
    check: ({ facts, subject, origin }) => {
      if (facts.state === 'unreadable') return LEDGER_UNREADABLE
      if (facts.state === 'external') {
        return deny('NOT_MANAGED', `Kleron didn't pull ${subject}, so there is nothing to review.`)
      }
      if (facts.requested === 'quarantined') return null
      if (origin === 'agent') return deny('USER_ONLY', 'Only you can trust a model.')
      if (facts.state === 'blocked') return deny('BLOCKED_MODEL', `Kleron blocks ${subject}.`)
      if (!facts.digestMatches) {
        return deny(
          'DIGEST_CHANGED',
          `${subject} changed since you opened this review.`,
          'Refresh the list and look at it again.'
        )
      }
      return null
    }
  })
  gate.register({
    id: 'ollama-delete',
    kind: 'model.delete',
    check: ({ facts, subject, origin }) => {
      if (origin === 'agent') return deny('USER_ONLY', 'Only you can delete a model.')
      if (facts.reason === 'user-click') return null
      if (!facts.managed) return deny('NOT_MANAGED', `Kleron didn't pull ${subject}.`)
      return facts.agreed ? null : deny('NO_CONSENT', `You didn't agree to remove ${subject}.`)
    }
  })
}

registerOllamaGuards(securityGate)
