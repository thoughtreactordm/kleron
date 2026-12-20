import { readFileSync } from 'fs'
import { join, relative, resolve } from 'path'
import { describe, expect, it, vi } from 'vitest'
import {
  EXTRA_BUNDLED_ICONS,
  ICON_SCAN_DIRS,
  SUBSET_COLLECTIONS,
  iconSourceFiles,
  iconTokens,
  parseIconToken,
  scanSubsetIconNames,
  subsetCollection
} from '../../../../scripts/viteIconSubset'
import { NUXT_UI_ICONS } from '../../../../scripts/nuxtUiOptions'

// An icon outside the bundled collections makes Iconify fetch it from
// api.iconify.design, which the prod CSP blocks (the heroicons menu icons did
// exactly that). Every static icon name in renderer + shared source must
// resolve to an icon in a bundled collection. The production build also cuts
// simple-icons and devicon-plain down to the names this same scanner finds
// (scripts/viteIconSubset.ts), so a name it misses would draw blank in prod.

vi.mock('@iconify/vue', () => ({ _api: { setFetch: () => {} }, addCollection: () => {} }))
import { BUNDLED_ICON_COLLECTIONS } from '../icons'

const SRC = resolve(__dirname, '../../..')
// The same directories the production build scans for its subset.
const ROOTS = ICON_SCAN_DIRS.map((d) => join(SRC, '..', d))

const icons = new Map(
  BUNDLED_ICON_COLLECTIONS.map((c) => [
    c.prefix,
    new Set([...Object.keys(c.icons), ...Object.keys(c.aliases ?? {})])
  ])
)
// Longest first, so `i-simple-icons-x` is not read as a `simple` prefix.
const prefixes = [...icons.keys()].sort((a, b) => b.length - a.length)

// Collections people reach for that are not bundled: their `prefix:name` form
// would otherwise slip past, since only bundled prefixes are recognised below.
const UNBUNDLED = [
  'lucide',
  'heroicons',
  'heroicons-outline',
  'heroicons-solid',
  'mdi',
  'ph',
  'carbon',
  'material-symbols',
  'ri',
  'bi',
  'octicon',
  'fa6-solid'
]

describe('bundled icons', () => {
  it('every static icon name resolves to a bundled collection', () => {
    const problems: string[] = []
    for (const file of ROOTS.flatMap((root) => iconSourceFiles(root))) {
      for (const token of iconTokens(readFileSync(file, 'utf8'))) {
        const parsed = parseIconToken(token, prefixes, UNBUNDLED)
        if (!parsed) continue
        const [prefix, name] = parsed
        // Template-literal stems like `i-tabler-${x}` end in '-'.
        if (name === '' || name.endsWith('-')) continue
        if (!icons.get(prefix)?.has(name)) problems.push(`${relative(SRC, file)}: ${token}`)
      }
    }
    expect(problems).toEqual([])
  })

  it('every Nuxt UI default icon override resolves to a bundled collection', () => {
    const bad = Object.entries(NUXT_UI_ICONS).flatMap(([slot, token]) => {
      const parsed = parseIconToken(token, prefixes, UNBUNDLED)
      if (!parsed || !icons.get(parsed[0])?.has(parsed[1])) return [`${slot}: ${token}`]
      return []
    })
    expect(bad).toEqual([])
  })

  it('every EXTRA_BUNDLED_ICONS entry is a real simple-icons / devicon-plain icon', () => {
    const bad = EXTRA_BUNDLED_ICONS.filter((token) => {
      const parsed = parseIconToken(token, SUBSET_COLLECTIONS)
      return !parsed || !icons.get(parsed[0])?.has(parsed[1])
    })
    expect(bad).toEqual([])
  })

  it('the production subset draws every scanned name, aliases included', () => {
    const scanned = scanSubsetIconNames(ROOTS)
    for (const prefix of SUBSET_COLLECTIONS) {
      const full = BUNDLED_ICON_COLLECTIONS.find((c) => c.prefix === prefix)!
      const names = scanned.get(prefix)!
      expect(names.size).toBeGreaterThan(0)
      const subset = subsetCollection(full, names)
      for (const name of names) {
        let resolved = name
        while (subset.aliases?.[resolved]) resolved = subset.aliases[resolved].parent
        expect(subset.icons[resolved], `${prefix}:${name}`).toBeDefined()
      }
      // The point of the subset: a small fraction of the full collection.
      expect(JSON.stringify(subset).length).toBeLessThan(JSON.stringify(full).length / 20)
    }
  })
})
