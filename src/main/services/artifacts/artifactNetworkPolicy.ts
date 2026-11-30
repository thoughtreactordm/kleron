// =============================================================================
// artifactNetworkPolicy — egress control for HTML artifacts (WS14-5).
// =============================================================================
// An artifact is agent-authored markup executing inside the desktop app. It is
// useful precisely because it can pull Tailwind / React / D3 off a CDN, so a
// hard no-network rule would gut it — but unrestricted egress was considered
// and rejected as a default (spec-artifacts §6).
//
// The policy is therefore deny-by-default with an explicit host allowlist,
// installed on the artifact's own `artifact:<id>` partition via
// `session.webRequest.onBeforeRequest`. Three things are refused no matter what
// the allowlist says:
//
//   - `file://`   — the artifact must never reach the user's filesystem
//   - loopback    — no talking to the user's dev servers or local daemons
//   - non-web schemes other than the artifact's own bytes
//
// `decideRequest` is deliberately pure so it can be unit-tested without an
// Electron session; only `applyArtifactNetworkPolicy` touches Electron.
// =============================================================================

import type { Session } from 'electron'
import { ARTIFACT_SCHEME, type ArtifactBlockedRequest } from '../../../shared/artifacts'

/** Schemes that never leave the document — no egress, so always permitted. */
const INERT_SCHEMES = new Set([`${ARTIFACT_SCHEME}:`, 'data:', 'blob:', 'about:', 'devtools:'])

/** Hosts that resolve back to the user's own machine. Never allowlistable. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]', '::', '[::]'])

export type ArtifactRequestDecision = { allow: true } | { allow: false; reason: string }

/**
 * Normalize an allowlist entry to a bare lowercase host. Users type these by
 * hand, so accept the shapes they reach for — `https://unpkg.com`, `unpkg.com/`,
 * `*.jsdelivr.net` — and reduce them all to `unpkg.com` / `jsdelivr.net`.
 * Returns null for entries that carry no usable host.
 */
export function normalizeAllowlistEntry(entry: string): string | null {
  let host = entry.trim().toLowerCase()
  if (!host) return null

  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '') // strip scheme
  host = host.split('/')[0] // strip path
  host = host.split('@').pop() ?? host // strip userinfo
  host = host.replace(/^\*\./, '') // `*.foo.com` → `foo.com`
  host = host.replace(/:\d+$/, '') // strip port
  host = host.replace(/\.$/, '') // strip FQDN trailing dot

  return host.length > 0 ? host : null
}

export function normalizeAllowlist(entries: readonly string[]): string[] {
  const hosts = new Set<string>()
  for (const entry of entries) {
    const host = normalizeAllowlistEntry(entry)
    if (host) hosts.add(host)
  }
  return [...hosts]
}

/** True when `host` is the allowlisted host itself or a subdomain of it. */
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
 * Install the policy on an artifact partition's session.
 *
 * `getAllowlist` is read per request rather than captured, so editing the
 * setting takes effect on the next reload without rebuilding the session — the
 * partition outlives any one panel and cannot be reconfigured after creation.
 *
 * Blocked requests are reported through `onBlocked` so the panel can say *why*
 * an artifact rendered unstyled; a silently cancelled CDN fetch is the most
 * confusing failure this policy can produce.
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
