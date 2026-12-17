import { describe, expect, it } from 'vitest'
import { FAMILIAR_SPECIES_IDS, parseFamiliarAvatar } from '@shared/familiar/avatar'
import * as kit from '../avatar/kit'
import {
  BADGE_MAX_SIZE,
  PORTRAIT_MIN_SIZE,
  renderAvatar,
  type AvatarOptions
} from '../avatar/renderAvatar'

function norm(svg: string): string {
  return svg.replace(/fam-clip-\d+/g, 'fam-clip')
}

describe('familiar avatar kit', () => {
  it('defines all 14 shipped species in kit.SPECIES matching FAMILIAR_SPECIES_IDS', () => {
    expect(FAMILIAR_SPECIES_IDS).toEqual([
      'cat',
      'fox',
      'rabbit',
      'bear',
      'owl',
      'frog',
      'raven',
      'bat',
      'mouse',
      'redpanda',
      'axolotl',
      'shiba',
      'moth',
      'otter'
    ])
    expect(Object.keys(kit.SPECIES)).toEqual([...FAMILIAR_SPECIES_IDS])
    for (const id of FAMILIAR_SPECIES_IDS) {
      expect(
        parseFamiliarAvatar({ species: id, color: 'stone', eye: 'ink', tone: 'soft' })
      ).toEqual({
        species: id,
        color: 'stone',
        eye: 'ink',
        tone: 'soft'
      })
    }
  })

  it('renders every species across every expression and app size with depth layers', () => {
    const expressions = Object.keys(kit.EXPR) as AvatarOptions['expression'][]
    for (const sp of FAMILIAR_SPECIES_IDS) {
      for (const expression of expressions) {
        for (const size of [96, 72, 44, 36, 32, 22, 16]) {
          const svg = renderAvatar({
            species: sp,
            color: kit.SPECIES[sp].colors.color,
            eye: kit.SPECIES[sp].colors.eye,
            tone: kit.SPECIES[sp].colors.tone ?? 'soft',
            expression,
            size,
            badge: true
          })
          expect(svg, `${sp}:${expression}:${size}`).toContain('<svg ')
          expect(svg, `${sp}:${expression}:${size}`).toContain(`expr-${expression}`)
          expect(svg, `${sp}:${expression}:${size}`).toContain('data-layer="ears"')
          expect(svg, `${sp}:${expression}:${size}`).toContain('data-layer="head"')
          expect(svg, `${sp}:${expression}:${size}`).toContain('data-layer="detail"')
          expect(svg, `${sp}:${expression}:${size}`).toContain('data-layer="face"')
          expect(svg, `${sp}:${expression}:${size}`).toContain('class="rig"')
          if (size <= BADGE_MAX_SIZE) {
            expect(svg, `${sp}:${size}`).toContain(' badge')
            expect(svg, `${sp}:${size}`).toContain(' flat')
            expect(svg, `${sp}:${size}`).toContain('<clipPath ')
            expect(svg, `${sp}:${size}`).toContain('class="badge-ring"')
          } else {
            expect(svg, `${sp}:${size}`).toContain('viewBox="-4 -4 108 108"')
            expect(svg, `${sp}:${size}`).not.toContain(' badge')
            expect(svg, `${sp}:${size}`).not.toContain('class="badge-ring"')
          }
          if (size < PORTRAIT_MIN_SIZE) {
            expect(svg, `${sp}:${size}`).toContain(' flat')
          } else {
            expect(svg, `${sp}:${size}`).not.toContain(' flat')
          }
          if (size <= 20) {
            expect(svg, `${sp}:${size}`).toContain(' tiny')
          }
        }
      }
    }
  })

  it('is deterministic for the same seed and defaults badge=true, backdrop=none', () => {
    const base: AvatarOptions = {
      species: 'cat',
      color: 'midnight',
      eye: 'amber',
      tone: 'soft',
      expression: 'idle',
      size: 32,
      seed: 'pip'
    }
    expect(norm(renderAvatar(base))).toBe(
      norm(renderAvatar({ ...base, badge: true, backdrop: 'none' }))
    )
    expect(norm(renderAvatar({ ...base, seed: 'pip' }))).not.toBe(
      norm(renderAvatar({ ...base, seed: 'orin' }))
    )
  })

  it('renders kawaii eye tracking, vector zzz, done sparkles, animated sweat, and springy whiskers', () => {
    const idleCat = renderAvatar({
      species: 'cat',
      color: 'midnight',
      eye: 'amber',
      tone: 'soft',
      expression: 'idle',
      size: 96,
      badge: false
    })
    expect(idleCat).toContain('class="eye-track"')
    expect(idleCat).toContain('class="eye-persp-l"')
    expect(idleCat).toContain('class="eye-persp-r"')
    expect(idleCat).toContain('class="whisk-l"')
    expect(idleCat).toContain('class="whisk-r"')

    const asleep = renderAvatar({
      species: 'owl',
      color: 'stone',
      eye: 'ink',
      tone: 'soft',
      expression: 'asleep',
      size: 96,
      badge: false
    })
    expect(asleep).toContain('class="zz-path"')
    expect(asleep).not.toContain('<text')

    const done = renderAvatar({
      species: 'moth',
      color: 'teal',
      eye: 'amber',
      tone: 'pastel',
      expression: 'done',
      size: 96,
      badge: false
    })
    expect(done).toContain('sparkle-anim')

    const failed = renderAvatar({
      species: 'otter',
      color: 'stone',
      eye: 'ink',
      tone: 'rich',
      expression: 'failed',
      size: 96,
      badge: false
    })
    expect(failed).toContain('sweat-anim')
    expect(failed).toContain('class="whisk-l"')
  })

  it('applies dark-fur rim, amber iris fallback, pale badge backdrop, and crisp ring on midnight fur', () => {
    const svg = renderAvatar({
      species: 'raven',
      color: 'midnight',
      eye: 'ink',
      tone: 'soft',
      expression: 'idle',
      size: 36,
      badge: true
    })
    expect(svg).toContain(' rim')
    expect(svg).toContain(' iris')
    expect(svg).toContain(' badge')
    expect(svg).toContain(' flat')
    expect(svg).toContain(`--eye:${kit.IRIS.amber}`)
    expect(svg).toContain('backdrop-pale')
    expect(svg).toContain('class="badge-ring"')
  })

  it('draws a soft backdrop and circular ring for non-dark badges by default, and supports ring=false', () => {
    const ringed = renderAvatar({
      species: 'fox',
      color: 'amber',
      eye: 'emerald',
      tone: 'soft',
      expression: 'idle',
      size: 36,
      badge: true
    })
    expect(ringed).toContain(' badge')
    expect(ringed).toContain('backdrop-soft')
    expect(ringed).toContain('class="badge-ring"')
    expect(ringed).toContain('vector-effect="non-scaling-stroke"')

    const unringed = renderAvatar({
      species: 'fox',
      color: 'amber',
      eye: 'emerald',
      tone: 'soft',
      expression: 'idle',
      size: 36,
      badge: true,
      ring: false
    })
    expect(unringed).toContain(' badge')
    expect(unringed).not.toContain('backdrop-soft')
    expect(unringed).not.toContain('badge-ring')

    const customBackdrop = renderAvatar({
      species: 'fox',
      color: 'amber',
      eye: 'emerald',
      tone: 'soft',
      expression: 'idle',
      size: 28,
      badge: true,
      backdrop: 'dark'
    })
    expect(customBackdrop).toContain('backdrop-dark')
    expect(customBackdrop).not.toContain('backdrop-soft')
    expect(customBackdrop).toContain('class="badge-ring"')
  })

  it('marks non-badge avatars below 44px as flat while leaving >=44px portraits transform-eligible', () => {
    const sub44 = renderAvatar({
      species: 'cat',
      color: 'stone',
      eye: 'amber',
      tone: 'soft',
      expression: 'idle',
      size: 40,
      badge: false
    })
    expect(sub44).not.toContain(' badge')
    expect(sub44).toContain(' flat')
    expect(sub44).not.toContain('badge-ring')

    const portrait = renderAvatar({
      species: 'cat',
      color: 'stone',
      eye: 'amber',
      tone: 'soft',
      expression: 'idle',
      size: 44,
      badge: false
    })
    expect(portrait).not.toContain(' badge')
    expect(portrait).not.toContain(' flat')

    const forcedBadge = renderAvatar({
      species: 'fox',
      color: 'amber',
      eye: 'emerald',
      tone: 'soft',
      expression: 'idle',
      size: 40,
      badge: 'always'
    })
    expect(forcedBadge).toContain(' badge')
    expect(forcedBadge).toContain(' flat')
    expect(forcedBadge).toContain('class="badge-ring"')
    expect(forcedBadge).toContain('backdrop-soft')
  })

  describe('accent', () => {
    const look = (species: AvatarOptions['species'], eye: AvatarOptions['eye']): AvatarOptions => ({
      species,
      color: 'stone',
      eye,
      tone: 'soft',
      expression: 'idle',
      size: 96,
      badge: false
    })

    it('colours the eyes of eyed species', () => {
      for (const sp of ['cat', 'fox', 'raven', 'shiba'] as const) {
        const svg = renderAvatar(look(sp, 'sky'))
        expect(svg, sp).toContain(' iris')
        expect(svg, sp).toContain(`--eye:${kit.IRIS.sky}`)
        expect(svg, sp).not.toContain('--accent')
      }
    })

    it('paints its own part on every non-eyed species, leaving the eyes ink', () => {
      const parts = {
        rabbit: 'ears',
        bear: 'nose',
        owl: 'face',
        frog: 'spots',
        bat: 'ears',
        mouse: 'ears',
        redpanda: 'face',
        axolotl: 'gills',
        moth: 'ears',
        otter: 'nose'
      } as const
      for (const [sp, part] of Object.entries(parts) as [AvatarOptions['species'], string][]) {
        const svg = renderAvatar(look(sp, 'violet'))
        expect(svg, sp).toContain(` acc-${part}`)
        expect(svg, sp).toContain(`--accent:${kit.accentFill(sp, 'violet')}`)
        expect(svg, sp).not.toContain(' iris')
      }
    })

    it('leaves the part as drawn on ink, and draws frog spots only when picked', () => {
      for (const sp of [
        'rabbit',
        'bear',
        'owl',
        'frog',
        'bat',
        'mouse',
        'redpanda',
        'axolotl',
        'moth',
        'otter'
      ] as const) {
        const svg = renderAvatar(look(sp, 'ink'))
        expect(svg, sp).not.toMatch(/<svg[^>]*\bacc-/)
        expect(svg, sp).not.toContain('--accent')
      }
      expect(renderAvatar(look('frog', 'ink'))).not.toContain('data-layer="accent"')
      expect(renderAvatar(look('frog', 'amber'))).toContain('data-layer="accent"')
    })
  })
})
