import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ROUTER_CONFIDENCE_THRESHOLD,
  RoutingProfileError,
  listRoutingProfiles,
  normalizeRoutingProfile,
  routingProfileSummaries,
  selectRoutingProfile
} from '../route'

const stored = {
  default: { name: 'Default', ladder: { cheap: ['claude:haiku'] } },
  'p-offline': {
    name: 'Offline',
    description: 'Local only',
    ladder: { local: ['ollama:qwen3:8b'] }
  }
}

describe('normalizeRoutingProfile', () => {
  it('fills every missing field and drops non-string ladder ids', () => {
    expect(
      normalizeRoutingProfile({ ladder: { local: ['ollama:a', 3], cheap: 'x' } }, 'Fast')
    ).toEqual({
      name: 'Fast',
      description: '',
      ladder: { local: ['ollama:a'], cheap: [], standard: [], strong: [] },
      confidenceThreshold: DEFAULT_ROUTER_CONFIDENCE_THRESHOLD,
      preferLocal: true,
      peerCap: true,
      escalateOnFailure: true,
      minTier: 'local'
    })
  })

  it('drops keys a profile no longer has, such as the retired familiarLocal', () => {
    const stored = { name: 'Old', preferLocal: false, familiarLocal: true }
    const profile = normalizeRoutingProfile(stored, 'x')
    expect(profile).not.toHaveProperty('familiarLocal')
    expect(profile.preferLocal).toBe(false)
  })

  it('clamps the confidence threshold to 0–1', () => {
    expect(normalizeRoutingProfile({ confidenceThreshold: 4 }, 'x').confidenceThreshold).toBe(1)
  })
})

describe('listRoutingProfiles', () => {
  it('is never empty', () => {
    expect(listRoutingProfiles({}).map((e) => e.id)).toEqual(['default'])
    expect(listRoutingProfiles(undefined).map((e) => e.id)).toEqual(['default'])
  })
})

describe('selectRoutingProfile', () => {
  it('uses the active profile when the call names none', () => {
    expect(selectRoutingProfile(stored, 'p-offline').profile.name).toBe('Offline')
  })

  it('falls back to the first profile when the active id is stale', () => {
    expect(selectRoutingProfile(stored, 'gone').id).toBe('default')
  })

  it('matches a requested profile by id, or by name in any case', () => {
    expect(selectRoutingProfile(stored, 'default', 'p-offline').id).toBe('p-offline')
    expect(selectRoutingProfile(stored, 'default', ' offline ').id).toBe('p-offline')
  })

  it('throws for an unknown requested profile, listing the real ones', () => {
    expect(() => selectRoutingProfile(stored, 'default', 'fast')).toThrow(RoutingProfileError)
    expect(() => selectRoutingProfile(stored, 'default', 'fast')).toThrow(/Default, Offline/)
  })
})

describe('routingProfileSummaries', () => {
  it('marks the active profile as the default', () => {
    expect(routingProfileSummaries(stored, 'p-offline')).toEqual([
      { name: 'Default', description: '', isDefault: false },
      { name: 'Offline', description: 'Local only', isDefault: true }
    ])
  })
})
