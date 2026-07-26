import { describe, it, expect } from 'vitest'
import { decideRequest, normalizeAllowlist, normalizeAllowlistEntry } from './artifactNetworkPolicy'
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
