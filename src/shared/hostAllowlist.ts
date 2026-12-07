// =============================================================================
// hostAllowlist — normalize hand-typed network allowlist entries to bare hosts.
// =============================================================================
// Shared by the artifact egress policy (main) and the widget permission
// mapping (main and renderer), so a widget's CSP and its consent screen name
// the same hosts. Pure: no node or electron imports.
// =============================================================================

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
