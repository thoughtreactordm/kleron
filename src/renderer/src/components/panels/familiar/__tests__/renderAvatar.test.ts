import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { FAMILIAR_SPECIES_IDS } from '@shared/familiar/avatar'
import * as kit from '../avatar/kit'
import { renderAvatar, type AvatarOptions } from '../avatar/renderAvatar'

interface ProtoOptions {
  species: string
  color: string
  eye: string
  tone: string
  expr: string
  size: number
  badge?: boolean
  backdrop?: string
  outline?: boolean
  swap?: boolean
}

interface ProtoKit {
  PAL: unknown
  TONES: unknown
  IRIS: unknown
  EYES: unknown
  MOUTHS: unknown
  BROWS: unknown
  EXPR: unknown
  SPECIES: unknown
  REACTIONS: unknown
  avatar: (o: ProtoOptions) => string
}

/**
 * Run a prototype's script in a sandbox and hand back `exported` (a JS expression over its globals).
 * The prototypes are copies of artifact versions, kept as fixtures because `.kleron/artifacts/` is
 * not tracked in git.
 */
function loadScript<T>(artifact: string, exported: string): T {
  const html = readFileSync(resolve(__dirname, 'fixtures', artifact), 'utf8')
  const script = html.slice(
    html.indexOf('<script>') + '<script>'.length,
    html.lastIndexOf('</script>')
  )
  const patched = script.replace(/render\(\)\s*$/, `globalThis.__exported = ${exported}\n`)
  const sandbox: {
    document: { addEventListener: () => void }
    Math: Math
    __exported?: T
  } = {
    document: {
      addEventListener() {
        return undefined
      }
    },
    Math
  }
  runInNewContext(patched, sandbox)
  if (!sandbox.__exported) throw new Error(`${artifact}: kit missing`)
  return sandbox.__exported
}

/**
 * The familiars prototype's kit and renderer, wearing v7's original animals:
 * the lineup comes from v7, the expression kit and dark-fur rules from familiars.
 */
function loadPrototype(): { proto: ProtoKit; animals: Record<string, unknown> } {
  const proto = loadScript<ProtoKit>(
    'avatar-prototype-familiars-v2.html',
    '{ PAL, TONES, IRIS, EYES, MOUTHS, BROWS, EXPR, SPECIES, REACTIONS, avatar }'
  )
  const { SPECIES: animals } = loadScript<{ SPECIES: Record<string, unknown> }>(
    'avatar-prototype-v7.html',
    '{ SPECIES }'
  )
  const species = proto.SPECIES as Record<string, unknown>
  for (const k of Object.keys(species)) delete species[k]
  Object.assign(species, animals)
  return { proto, animals }
}

const { proto, animals } = loadPrototype()

function norm(svg: string): string {
  return svg.replace(/fam-clip-\d+/g, 'fam-clip')
}

describe('familiar avatar kit', () => {
  it('matches the prototype tables', () => {
    expect(kit.PAL).toEqual(proto.PAL)
    expect(kit.TONES).toEqual(proto.TONES)
    expect(kit.IRIS).toEqual(proto.IRIS)
    expect(kit.EYES).toEqual(proto.EYES)
    expect(kit.MOUTHS).toEqual(proto.MOUTHS)
    expect(kit.BROWS).toEqual(proto.BROWS)
    expect(kit.EXPR).toEqual(proto.EXPR)
    expect([...kit.REACTIONS]).toEqual(proto.REACTIONS)
  })

  it("draws v7's original animals verbatim", () => {
    const geometry = Object.fromEntries(
      Object.entries(kit.SPECIES).map(([k, sp]) => {
        const rest: Partial<kit.FamiliarSpecies> = { ...sp }
        // Kleron's own additions: v7 has no labels, default colours or accents.
        delete rest.label
        delete rest.colors
        delete rest.accent
        return [k, rest]
      })
    )
    expect(geometry).toEqual(animals)
    expect(Object.keys(kit.SPECIES)).toEqual([...FAMILIAR_SPECIES_IDS])
  })

  it('matches the prototype svg', () => {
    const random = Math.random
    Math.random = () => 0.37
    try {
      const species = Object.keys(kit.SPECIES) as AvatarOptions['species'][]
      const expressions = Object.keys(kit.EXPR) as AvatarOptions['expression'][]
      const colors = Object.keys(kit.PAL) as AvatarOptions['color'][]
      const eyes = Object.keys(kit.IRIS) as AvatarOptions['eye'][]
      const tones = Object.keys(kit.TONES) as AvatarOptions['tone'][]
      const cases: AvatarOptions[] = []

      // Every animal in every expression, at the sizes the app draws it (96 picker, 72 feed, 32 badge, 22 header, 16 tiny).
      for (const sp of species) {
        for (const expression of expressions) {
          for (const size of [96, 72, 32, 22, 16]) {
            // The prototype only colours eyes, so animals with another accent part are matched unaccented.
            cases.push({
              ...kit.SPECIES[sp].colors,
              eye: kit.SPECIES[sp].accent.part === 'eyes' ? kit.SPECIES[sp].colors.eye : 'ink',
              tone: kit.SPECIES[sp].colors.tone ?? 'soft',
              species: sp,
              expression,
              size,
              badge: true,
              backdrop: 'none'
            })
          }
        }
        // Dark fur's rim and lifted disc on each animal's badge.
        cases.push({
          species: sp,
          color: 'midnight',
          eye: 'ink',
          tone: 'rich',
          expression: 'idle',
          size: 32,
          badge: true,
          backdrop: 'none'
        })
      }
      for (const size of [16, 20, 24, 32, 48, 200]) {
        for (const badge of [true, false]) {
          cases.push({
            species: 'cat',
            color: 'midnight',
            eye: 'amber',
            tone: 'soft',
            expression: 'idle',
            size,
            badge,
            backdrop: 'none'
          })
        }
      }
      for (const backdrop of ['none', 'dark', 'pale'] as const) {
        cases.push({
          species: 'owl',
          color: 'midnight',
          eye: 'ink',
          tone: 'rich',
          expression: 'asleep',
          size: 32,
          badge: true,
          backdrop
        })
      }
      for (const color of colors) {
        for (const eye of eyes) {
          for (const tone of tones) {
            cases.push({
              species: 'fox',
              color,
              eye,
              tone,
              expression: 'failed',
              size: 28,
              badge: true,
              backdrop: 'none',
              outline: true,
              swap: true
            })
          }
        }
      }

      for (const c of cases) {
        const got = norm(renderAvatar(c))
        const expected = norm(
          proto.avatar({
            species: c.species,
            color: c.color,
            eye: c.eye,
            tone: c.tone,
            expr: c.expression,
            size: c.size,
            badge: c.badge,
            backdrop: c.backdrop,
            outline: c.outline,
            swap: c.swap
          })
        )
        expect(got, JSON.stringify(c)).toBe(expected)
      }

      const base = {
        species: 'cat' as const,
        color: 'midnight' as const,
        eye: 'amber' as const,
        tone: 'soft' as const,
        expression: 'idle' as const,
        size: 32
      }
      expect(norm(renderAvatar(base))).toBe(
        norm(renderAvatar({ ...base, badge: true, backdrop: 'none' }))
      )
    } finally {
      Math.random = random
    }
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

    it('colours the eyes of the cat and fox', () => {
      for (const sp of ['cat', 'fox'] as const) {
        const svg = renderAvatar(look(sp, 'sky'))
        expect(svg).toContain(' iris')
        expect(svg).toContain(`--eye:${kit.IRIS.sky}`)
        expect(svg).not.toContain('--accent')
      }
    })

    it('paints its own part on every other animal, leaving the eyes ink', () => {
      const parts = { rabbit: 'ears', bear: 'nose', owl: 'face', frog: 'spots' } as const
      for (const [sp, part] of Object.entries(parts) as [AvatarOptions['species'], string][]) {
        const svg = renderAvatar(look(sp, 'violet'))
        expect(svg, sp).toContain(` acc-${part}`)
        expect(svg, sp).toContain(`--accent:${kit.accentFill(sp, 'violet')}`)
        expect(svg, sp).not.toContain(' iris')
      }
    })

    it('leaves the part as drawn on ink, and draws the frog spots only when picked', () => {
      for (const sp of ['rabbit', 'bear', 'owl', 'frog'] as const) {
        const svg = renderAvatar(look(sp, 'ink'))
        expect(svg, sp).not.toContain('acc-')
        expect(svg, sp).not.toContain('--accent')
      }
      expect(renderAvatar(look('frog', 'ink'))).not.toContain('data-layer="accent"')
      expect(renderAvatar(look('frog', 'amber'))).toContain('data-layer="accent"')
    })
  })
})
