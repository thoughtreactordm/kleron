import { describe, expect, it } from 'vitest'
import { FAMILIAR_SPECIES_IDS, parseFamiliarAvatar } from '@shared/familiar/avatar'
import * as kit from '../avatar/kit'
import { renderAvatar, type AvatarOptions } from '../avatar/renderAvatar'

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
        for (const size of [96, 72, 32, 22, 16]) {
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
          if (size <= 32) {
            expect(svg, `${sp}:${size}`).toContain(' badge')
            expect(svg, `${sp}:${size}`).toContain('<clipPath ')
          } else {
            expect(svg, `${sp}:${size}`).toContain('viewBox="-4 -4 108 108"')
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

  it('applies dark-fur rim, amber iris fallback, and pale badge backdrop on midnight fur', () => {
    const svg = renderAvatar({
      species: 'raven',
      color: 'midnight',
      eye: 'ink',
      tone: 'soft',
      expression: 'idle',
      size: 32,
      badge: true
    })
    expect(svg).toContain(' rim')
    expect(svg).toContain(' iris')
    expect(svg).toContain(`--eye:${kit.IRIS.amber}`)
    expect(svg).toContain('backdrop-pale')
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
