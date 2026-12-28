// Normalizes hand-typed network allowlist entries to bare hosts. Shared by the artifact egress
// policy and the widget permission mapping, so a widget's CSP and its consent screen name the same
// hosts. Pure: no node or electron imports.

/**
 * Normalizes an entry to a bare lowercase host, since users type these by hand: a scheme, a path,
 * a leading wildcard label, a port or a trailing dot are all stripped, so `https://unpkg.com` and
 * `unpkg.com/` both become `unpkg.com`. Returns null when no usable host remains.
 */
export function normalizeAllowlistEntry(entry: string): string | null {
  let host = entry.trim().toLowerCase()
  if (!host) return null

  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
  host = host.split('/')[0]
  host = host.split('@').pop() ?? host
  host = host.replace(/^\*\./, '')
  host = host.replace(/:\d+$/, '')
  host = host.replace(/\.$/, '')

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
