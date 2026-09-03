import { describe, it, expect, beforeEach } from 'vitest'
import {
  hasPreviewGrant,
  recordPreviewGrant,
  touchPreviewGrant,
  hasAnyPreviewGrant,
  grantedTiers,
  revokePreviewGrant,
  clearPreviewGrants,
  PREVIEW_GRANT_IDLE_MS
} from './previewGrants'

const CONV = 'conv-1'

describe('previewGrants', () => {
  beforeEach(() => clearPreviewGrants(CONV))

  it('starts with no grant', () => {
    expect(hasPreviewGrant(CONV, 'observe')).toBe(false)
    expect(hasAnyPreviewGrant(CONV)).toBe(false)
    expect(grantedTiers(CONV)).toEqual([])
  })

  it('records and reports a granted tier', () => {
    const t0 = 1_000_000
    recordPreviewGrant(CONV, 'observe', t0)
    expect(hasPreviewGrant(CONV, 'observe', t0)).toBe(true)
    expect(hasAnyPreviewGrant(CONV, t0)).toBe(true)
    expect(grantedTiers(CONV, t0)).toEqual(['observe'])
  })

  it('does not let one tier imply another', () => {
    const t0 = 1_000_000
    recordPreviewGrant(CONV, 'observe', t0)
    expect(hasPreviewGrant(CONV, 'input', t0)).toBe(false)
    expect(hasPreviewGrant(CONV, 'evaluate', t0)).toBe(false)
  })

  it('accumulates multiple tiers', () => {
    const t0 = 1_000_000
    recordPreviewGrant(CONV, 'observe', t0)
    recordPreviewGrant(CONV, 'input', t0)
    expect(grantedTiers(CONV, t0).sort()).toEqual(['input', 'observe'])
  })

  it('expires after the idle window', () => {
    const t0 = 1_000_000
    recordPreviewGrant(CONV, 'observe', t0)
    const justInside = t0 + PREVIEW_GRANT_IDLE_MS
    expect(hasPreviewGrant(CONV, 'observe', justInside)).toBe(true)
    const past = t0 + PREVIEW_GRANT_IDLE_MS + 1
    expect(hasPreviewGrant(CONV, 'observe', past)).toBe(false)
  })

  it('slides the idle window forward on touch', () => {
    const t0 = 1_000_000
    recordPreviewGrant(CONV, 'observe', t0)
    // touch near the edge, then check past the original expiry
    const t1 = t0 + PREVIEW_GRANT_IDLE_MS - 10
    touchPreviewGrant(CONV, t1)
    const wouldHaveExpired = t0 + PREVIEW_GRANT_IDLE_MS + 1
    expect(hasPreviewGrant(CONV, 'observe', wouldHaveExpired)).toBe(true)
    // but still expires relative to the new lastUsedAt
    expect(hasPreviewGrant(CONV, 'observe', t1 + PREVIEW_GRANT_IDLE_MS + 1)).toBe(false)
  })

  it('revoke drops all tiers immediately', () => {
    const t0 = 1_000_000
    recordPreviewGrant(CONV, 'observe', t0)
    recordPreviewGrant(CONV, 'input', t0)
    revokePreviewGrant(CONV)
    expect(hasAnyPreviewGrant(CONV, t0)).toBe(false)
    expect(grantedTiers(CONV, t0)).toEqual([])
  })

  it('scopes grants per conversation', () => {
    const t0 = 1_000_000
    recordPreviewGrant('conv-a', 'observe', t0)
    expect(hasPreviewGrant('conv-a', 'observe', t0)).toBe(true)
    expect(hasPreviewGrant('conv-b', 'observe', t0)).toBe(false)
    clearPreviewGrants('conv-a')
  })
})
