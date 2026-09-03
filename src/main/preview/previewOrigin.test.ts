import { describe, it, expect } from 'vitest'
import { resolvePreviewNavigation } from './previewOrigin'

describe('resolvePreviewNavigation', () => {
  const base = 'http://localhost:5173/'

  it('resolves a relative path against the current origin', () => {
    const r = resolvePreviewNavigation(base, '/settings')
    expect(r).toEqual({
      ok: true,
      url: 'http://localhost:5173/settings',
      origin: 'http://localhost:5173'
    })
  })

  it('resolves a bare path without a leading slash', () => {
    const r = resolvePreviewNavigation('http://localhost:5173/app/', 'nested')
    expect(r.ok && r.url).toBe('http://localhost:5173/app/nested')
  })

  it('accepts an absolute URL on the same origin', () => {
    const r = resolvePreviewNavigation(base, 'http://localhost:5173/dashboard?tab=1')
    expect(r.ok && r.url).toBe('http://localhost:5173/dashboard?tab=1')
  })

  it('preserves a non-default port as part of the origin', () => {
    const r = resolvePreviewNavigation('http://localhost:3000/', '/x')
    expect(r.ok && r.url).toBe('http://localhost:3000/x')
    // a different port is a different origin
    const off = resolvePreviewNavigation('http://localhost:3000/', 'http://localhost:5173/x')
    expect(off.ok).toBe(false)
  })

  it('rejects an off-origin absolute URL', () => {
    const r = resolvePreviewNavigation(base, 'https://evil.example.com/steal')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.error).toMatch(/dev-server origin/)
  })

  it('rejects a protocol-relative URL that changes host', () => {
    const r = resolvePreviewNavigation(base, '//evil.example.com/x')
    expect(r.ok).toBe(false)
  })

  it('rejects when there is no current URL', () => {
    expect(resolvePreviewNavigation(null, '/x').ok).toBe(false)
    expect(resolvePreviewNavigation(undefined, '/x').ok).toBe(false)
    expect(resolvePreviewNavigation('', '/x').ok).toBe(false)
  })

  it('rejects an empty or whitespace path', () => {
    expect(resolvePreviewNavigation(base, '').ok).toBe(false)
    expect(resolvePreviewNavigation(base, '   ').ok).toBe(false)
  })

  it('rejects a malformed current URL', () => {
    expect(resolvePreviewNavigation('not a url', '/x').ok).toBe(false)
  })
})
