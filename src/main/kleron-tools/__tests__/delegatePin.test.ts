import { describe, expect, it } from 'vitest'
import {
  RoutingProfileError,
  newRoutingProfile,
  selectRoutingProfile,
  type RoutingProfiles
} from '../../../shared/delegate/route'
import { pinDelegateProfile } from '../delegatePin'

const profiles: RoutingProfiles = {
  default: newRoutingProfile('Default'),
  cheap: {
    ...newRoutingProfile('Cheap first'),
    ladder: { local: [], cheap: ['claude:haiku'], standard: ['claude:sonnet'], strong: [] }
  }
}

const deps = (routerOn = true): Parameters<typeof pinDelegateProfile>[2] => ({
  resolve: (requested) => selectRoutingProfile(profiles, 'default', requested ?? undefined),
  routerOn: () => routerOn
})

describe('pinDelegateProfile (WS31-27)', () => {
  it('passes a non-Familiar session through untouched', () => {
    expect(pinDelegateProfile(undefined, { profile: 'cheap' }, deps())).toEqual({
      profile: 'cheap'
    })
    expect(pinDelegateProfile(undefined, {}, deps())).toEqual({ profile: undefined })
  })

  it("defaults a Familiar run's call to its mandate's profile, or the default one", () => {
    expect(pinDelegateProfile('cheap', {}, deps())).toEqual({ profile: 'cheap' })
    expect(pinDelegateProfile(null, {}, deps())).toEqual({ profile: 'default' })
    // Naming its own profile, by name or id, is fine.
    expect(pinDelegateProfile('cheap', { profile: 'Cheap First' }, deps())).toEqual({
      profile: 'cheap'
    })
  })

  it('refuses another profile, with the reason', () => {
    const r = pinDelegateProfile('cheap', { profile: 'Default' }, deps())
    expect(r).toEqual({
      refused: expect.stringMatching(/"Cheap first" routing profile only, so "Default" was refused/)
    })
    expect(pinDelegateProfile(null, { profile: 'cheap' }, deps())).toHaveProperty('refused')
    expect(pinDelegateProfile(null, { profile: 'nope' }, deps())).toEqual({
      refused: expect.stringMatching(/Unknown routing profile "nope"/)
    })
  })

  it('refuses an explicit model off the pinned ladder while routing is on', () => {
    expect(pinDelegateProfile('cheap', { model: 'claude:sonnet' }, deps())).toEqual({
      profile: 'cheap'
    })
    expect(pinDelegateProfile('cheap', { model: 'claude:opus' }, deps())).toEqual({
      refused: expect.stringMatching(/isn't on the "Cheap first".*claude:haiku, claude:sonnet/)
    })
    expect(pinDelegateProfile('cheap', { model: 'claude:opus' }, deps(false))).toEqual({
      profile: 'cheap'
    })
  })

  it('refuses every call once the pinned profile is gone', () => {
    const r = pinDelegateProfile(
      'deleted',
      {},
      {
        ...deps(),
        resolve: (req) => {
          if (req === 'deleted') throw new RoutingProfileError('Unknown routing profile "deleted".')
          return selectRoutingProfile(profiles, 'default', req ?? undefined)
        }
      }
    )
    expect(r).toEqual({ refused: expect.stringMatching(/routing profile is gone/) })
  })
})

describe('pinDelegateProfile: a floored profile (spec-familiar-sidekick SK8)', () => {
  const floored: RoutingProfiles = {
    default: newRoutingProfile('Default'),
    research: {
      ...newRoutingProfile('Research'),
      minTier: 'standard',
      ladder: {
        local: ['ollama:qwen3:8b'],
        cheap: ['claude:haiku'],
        standard: ['claude:sonnet'],
        strong: ['claude:opus']
      }
    }
  }
  const on = (routerOn = true): Parameters<typeof pinDelegateProfile>[2] => ({
    resolve: (requested) => selectRoutingProfile(floored, 'default', requested ?? undefined),
    routerOn: () => routerOn
  })

  it('refuses an explicit model below the floor, and keeps one at or above it', () => {
    expect(pinDelegateProfile('research', { model: 'claude:sonnet' }, on())).toEqual({
      profile: 'research'
    })
    expect(pinDelegateProfile('research', { model: 'ollama:qwen3:8b' }, on())).toEqual({
      refused: expect.stringMatching(
        /"ollama:qwen3:8b" is a local model, below the standard floor.*claude:sonnet, claude:opus\.$/
      )
    })
  })

  it('refuses to delegate while routing is off, since only the router holds the floor', () => {
    expect(pinDelegateProfile('research', {}, on(false))).toEqual({
      refused: expect.stringMatching(/standard floor, which only smart routing can hold/)
    })
  })
})
