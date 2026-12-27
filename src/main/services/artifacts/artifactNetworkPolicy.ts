// Egress control for html artifacts: deny by default, with an explicit host allowlist installed on
// the artifact's partition session. file://, loopback and other non-web schemes are refused
// whatever the allowlist says. decideRequest stays pure so unit tests need no Electron session.

import type { Session } from 'electron'
import { ARTIFACT_SCHEME, type ArtifactBlockedRequest } from '../../../shared/artifacts'
import { normalizeAllowlist, normalizeAllowlistEntry } from '../../../shared/hostAllowlist'

/** Schemes that never leave the document — no egress, so always permitted. */
const INERT_SCHEMES = new Set([`${ARTIFACT_SCHEME}:`, 'data:', 'blob:', 'about:', 'devtools:'])

/** Hosts that resolve back to the user's own machine. Never allowlistable. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]', '::', '[::]'])

export type ArtifactRequestDecision = { allow: true } | { allow: false; reason: string }

export { normalizeAllowlist, normalizeAllowlistEntry }

function hostMatches(host: string, allowed: string): boolean {
  return host === allowed || host.endsWith(`.${allowed}`)
}

function isLoopback(host: string): boolean {
  if (LOOPBACK_HOSTS.has(host)) return true
  if (host.endsWith('.localhost')) return true
  // The whole 127.0.0.0/8 block, not just 127.0.0.1.
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host)
}

/**
 * Decide whether an artifact may issue `url`. `allowlist` is the effective list
 * — the user's setting plus whatever the artifact's own `meta.network` adds.
 */
export function decideRequest(url: string, allowlist: readonly string[]): ArtifactRequestDecision {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    // surfaced: the denial reason 'Malformed URL' goes back to the caller
    return { allow: false, reason: 'Malformed URL' }
  }

  const scheme = parsed.protocol.toLowerCase()
  if (INERT_SCHEMES.has(scheme)) return { allow: true }
  if (scheme === 'file:') return { allow: false, reason: 'Local file access is not permitted' }
  if (scheme !== 'http:' && scheme !== 'https:') {
    return { allow: false, reason: `Scheme "${parsed.protocol}" is not permitted` }
  }

  // `hostname` (not `host`) so a port never defeats the comparison, and it
  // already strips the brackets Chromium puts around IPv6 literals.
  const host = parsed.hostname.toLowerCase()
  if (isLoopback(host)) {
    return { allow: false, reason: 'Localhost is blocked for artifacts' }
  }

  const allowed = normalizeAllowlist(allowlist).some((entry) => hostMatches(host, entry))
  return allowed ? { allow: true } : { allow: false, reason: `${host} is not on the allowlist` }
}

/**
 * Installs the policy on an artifact partition's session. getAllowlist is read per request, so a
 * Settings edit applies on the next reload without rebuilding the session. Blocked requests go to
 * onBlocked so the panel can explain why an artifact rendered unstyled.
 */
export function applyArtifactNetworkPolicy(
  session: Session,
  artifactId: string,
  getAllowlist: () => string[],
  onBlocked?: (blocked: ArtifactBlockedRequest) => void
): void {
  session.webRequest.onBeforeRequest((details, callback) => {
    const decision = decideRequest(details.url, getAllowlist())
    if (decision.allow) {
      callback({})
      return
    }
    onBlocked?.({ artifactId, url: details.url, reason: decision.reason })
    callback({ cancel: true })
  })
}
