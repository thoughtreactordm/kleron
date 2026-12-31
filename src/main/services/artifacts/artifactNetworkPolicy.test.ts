import { describe, it, expect } from 'vitest'
import {
  buildArtifactCsp,
  decideRequest,
  normalizeAllowlist,
  normalizeAllowlistEntry
} from './artifactNetworkPolicy'
import { DEFAULT_ARTIFACT_NETWORK_ALLOWLIST } from '../../../shared/artifacts'

const ALLOW = DEFAULT_ARTIFACT_NETWORK_ALLOWLIST

describe('normalizeAllowlistEntry', () => {
  it('reduces the shapes users actually type to a bare host', () => {
    expect(normalizeAllowlistEntry('https://unpkg.com')).toBe('unpkg.com')
    expect(normalizeAllowlistEntry('  UNPKG.com/  ')).toBe('unpkg.com')
    expect(normalizeAllowlistEntry('*.jsdelivr.net')).toBe('jsdelivr.net')
    expect(normalizeAllowlistEntry('cdn.example.com:8443')).toBe('cdn.example.com')
    expect(normalizeAllowlistEntry('https://cdn.example.com/npm/pkg@1')).toBe('cdn.example.com')
  })

  it('rejects entries with no usable host', () => {
    expect(normalizeAllowlistEntry('')).toBeNull()
    expect(normalizeAllowlistEntry('   ')).toBeNull()
    expect(normalizeAllowlistEntry('https://')).toBeNull()
  })

  it('dedupes normalized entries', () => {
    expect(normalizeAllowlist(['unpkg.com', 'https://unpkg.com/', '*.unpkg.com'])).toEqual([
      'unpkg.com'
    ])
  })
})

describe('decideRequest', () => {
  it('serves the artifact its own bytes', () => {
    expect(decideRequest('kleron-artifact://abc-demo/v2', []).allow).toBe(true)
  })

  it('allows in-document schemes that cannot egress', () => {
    expect(decideRequest('data:text/css,body{}', []).allow).toBe(true)
    expect(decideRequest('blob:kleron-artifact://abc-demo/uuid', []).allow).toBe(true)
    expect(decideRequest('about:blank', []).allow).toBe(true)
  })

  it('allows allowlisted CDNs, including subdomains', () => {
    expect(decideRequest('https://cdn.tailwindcss.com', ALLOW).allow).toBe(true)
    expect(decideRequest('https://unpkg.com/react@18/umd/react.js', ALLOW).allow).toBe(true)
    expect(decideRequest('https://fonts.gstatic.com/s/inter/v13/font.woff2', ALLOW).allow).toBe(
      true
    )
    expect(decideRequest('https://esm.unpkg.com/thing', ALLOW).allow).toBe(true)
  })

  it('denies hosts that are not on the allowlist', () => {
    const decision = decideRequest('https://evil.example.com/beacon?data=1', ALLOW)
    expect(decision.allow).toBe(false)
    expect(decision).toMatchObject({ reason: expect.stringContaining('evil.example.com') })
  })

  it('does not treat an allowlisted host as a suffix match', () => {
    // `notunpkg.com` must not slip through on `unpkg.com`.
    expect(decideRequest('https://notunpkg.com/x.js', ALLOW).allow).toBe(false)
  })

  it('denies file:// regardless of the allowlist', () => {
    expect(decideRequest('file:///etc/passwd', ['/etc', 'file://']).allow).toBe(false)
  })

  it('denies localhost in every form, even when allowlisted', () => {
    const withLocalhost = [...ALLOW, 'localhost', '127.0.0.1', 'dev.localhost']
    for (const url of [
      'http://localhost:5173/main.js',
      'http://127.0.0.1:3000/api',
      'http://127.1.2.3/api',
      'https://dev.localhost/x',
      'http://[::1]:8080/',
      'http://0.0.0.0:9000/'
    ]) {
      expect(decideRequest(url, withLocalhost), url).toMatchObject({ allow: false })
    }
  })

  it('denies non-web schemes', () => {
    expect(decideRequest('ws://unpkg.com/socket', ALLOW).allow).toBe(false)
    expect(decideRequest('ftp://unpkg.com/pkg.tar', ALLOW).allow).toBe(false)
  })

  it('denies malformed URLs', () => {
    expect(decideRequest('not a url', ALLOW).allow).toBe(false)
  })

  it('denies everything when the allowlist is emptied', () => {
    expect(decideRequest('https://unpkg.com/react.js', []).allow).toBe(false)
  })
})

function parseCsp(header: string): Map<string, string[]> {
  const map = new Map<string, string[]>()
  for (const part of header.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean)
    if (tokens.length === 0) continue
    map.set(tokens[0], tokens.slice(1))
  }
  return map
}

describe('buildArtifactCsp', () => {
  it('builds a deny-by-default policy for the default allowlist with inline, data/blob, and CDN hosts', () => {
    const csp = buildArtifactCsp(ALLOW)
    const directives = parseCsp(csp)

    expect(directives.get('default-src')).toEqual(["'none'"])
    expect(directives.get('frame-src')).toEqual(["'none'"])
    expect(directives.get('object-src')).toEqual(["'none'"])
    expect(directives.get('base-uri')).toEqual(["'none'"])
    expect(directives.get('form-action')).toEqual(["'none'"])
    expect(directives.get('worker-src')).toEqual(['blob:'])

    for (const key of ['script-src', 'style-src'] as const) {
      const tokens = directives.get(key) ?? []
      expect(tokens).toContain("'unsafe-inline'")
      expect(tokens).toContain('data:')
      expect(tokens).toContain('blob:')
    }

    for (const key of ['img-src', 'font-src', 'media-src', 'connect-src'] as const) {
      const tokens = directives.get(key) ?? []
      expect(tokens).not.toContain("'unsafe-inline'")
      expect(tokens).toContain('data:')
      expect(tokens).toContain('blob:')
    }

    for (const host of ALLOW) {
      for (const key of [
        'script-src',
        'style-src',
        'img-src',
        'font-src',
        'media-src',
        'connect-src'
      ] as const) {
        const tokens = directives.get(key) ?? []
        expect(tokens).toContain(`https://${host}:*`)
        expect(tokens).toContain(`http://${host}:*`)
        expect(tokens).toContain(`https://*.${host}:*`)
        expect(tokens).toContain(`http://*.${host}:*`)
      }
    }
  })

  it('normalizes and dedupes an edited allowlist', () => {
    const csp = buildArtifactCsp([
      'https://CDN.Example.com:8443/pkg',
      '*.cdn.example.com',
      'assets.acme.org/'
    ])
    const scriptTokens = parseCsp(csp).get('script-src') ?? []

    expect(scriptTokens).toContain('https://cdn.example.com:*')
    expect(scriptTokens).toContain('http://cdn.example.com:*')
    expect(scriptTokens).toContain('https://*.cdn.example.com:*')
    expect(scriptTokens).toContain('https://assets.acme.org:*')
    expect(scriptTokens.filter((t) => t === 'https://cdn.example.com:*')).toHaveLength(1)
    expect(csp).not.toContain('unpkg.com')
  })

  it('emits no remote hosts when the allowlist is empty while keeping inline, data and blob', () => {
    const csp = buildArtifactCsp([])
    const directives = parseCsp(csp)

    expect(csp).not.toContain('http://')
    expect(csp).not.toContain('https://')
    expect(directives.get('default-src')).toEqual(["'none'"])
    expect(directives.get('script-src')).toEqual(["'unsafe-inline'", 'data:', 'blob:'])
    expect(directives.get('style-src')).toEqual(["'unsafe-inline'", 'data:', 'blob:'])
    expect(directives.get('img-src')).toEqual(['data:', 'blob:'])
    expect(directives.get('font-src')).toEqual(['data:', 'blob:'])
    expect(directives.get('media-src')).toEqual(['data:', 'blob:'])
    expect(directives.get('connect-src')).toEqual(['data:', 'blob:'])
    expect(directives.get('frame-src')).toEqual(["'none'"])
    expect(directives.get('form-action')).toEqual(["'none'"])
  })

  it('never emits loopback entries in any form', () => {
    const csp = buildArtifactCsp([
      'localhost',
      'LOCALHOST:5173',
      'http://localhost:8080/api',
      'dev.localhost',
      '*.localhost',
      '127.0.0.1',
      '127.1.2.3',
      '0.0.0.0',
      '::1',
      '[::1]',
      'http://[::1]:3000',
      '::',
      'unpkg.com'
    ])

    expect(csp).not.toMatch(/localhost|127\.|0\.0\.0\.0|::/)
    expect(csp).toContain('https://unpkg.com:*')
  })

  it('omits invalid wildcard subdomains for non-loopback IPv4 literals', () => {
    const scriptTokens = parseCsp(buildArtifactCsp(['192.0.2.10'])).get('script-src') ?? []
    expect(scriptTokens).toContain('https://192.0.2.10:*')
    expect(scriptTokens).toContain('http://192.0.2.10:*')
    expect(scriptTokens).not.toContain('https://*.192.0.2.10:*')
  })

  it('drops malformed entries that could inject CSP directives', () => {
    const csp = buildArtifactCsp([
      'unpkg.com; default-src *',
      'evil.com bar.com',
      "'unsafe-eval'",
      '*',
      'foo..bar.com',
      'cdn.jsdelivr.net'
    ])
    const directives = parseCsp(csp)

    expect(directives.get('default-src')).toEqual(["'none'"])
    expect(csp).not.toContain('unsafe-eval')
    expect(csp).not.toContain('evil.com')
    expect(csp).not.toContain('foo..bar.com')
    expect(csp).toContain('https://cdn.jsdelivr.net:*')
  })
})
