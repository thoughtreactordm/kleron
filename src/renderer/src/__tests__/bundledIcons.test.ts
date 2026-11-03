import { readdirSync, readFileSync, statSync } from 'fs'
import { join, relative, resolve } from 'path'
import { describe, expect, it, vi } from 'vitest'

// An icon outside the bundled collections makes Iconify fetch it from
// api.iconify.design, which the prod CSP blocks (the heroicons menu icons did
// exactly that). Every static icon name in renderer + shared source must
// resolve to an icon in a bundled collection.

vi.mock('@iconify/vue', () => ({ _api: { setFetch: () => {} }, addCollection: () => {} }))
import { BUNDLED_ICON_COLLECTIONS } from '../icons'

const SRC = resolve(__dirname, '../../..')
const ROOTS = ['renderer', 'shared'].map((d) => join(SRC, d))

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path)
    return /\.(ts|vue)$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })
}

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
  'heroicons',
  'heroicons-outline',
  'heroicons-solid',
  'mdi',
  'tabler',
  'ph',
  'carbon',
  'material-symbols',
  'ri',
  'bi',
  'octicon',
  'fa6-solid'
]

/** `i-lucide-x` / `lucide:x` → [prefix, name], or null when it isn't an icon name. */
function parse(literal: string): [string, string] | null {
  const colon = /^([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(literal)
  if (colon) {
    const [, prefix, name] = colon
    return icons.has(prefix) || UNBUNDLED.includes(prefix) ? [prefix, name] : null
  }
  if (!literal.startsWith('i-')) return null
  const rest = literal.slice(2)
  const prefix = prefixes.find((p) => rest.startsWith(`${p}-`))
  return prefix ? [prefix, rest.slice(prefix.length + 1)] : ['?', rest]
}

describe('bundled icons', () => {
  it('every static icon name resolves to a bundled collection', () => {
    const problems: string[] = []
    for (const file of ROOTS.flatMap(sourceFiles)) {
      const text = readFileSync(file, 'utf8')
      // Quoted literals and whitespace-separated class tokens.
      for (const m of text.matchAll(
        /(?<=["'`\s])(i-[a-z0-9-]+|[a-z0-9-]+:[a-z0-9-]+)(?=["'`\s])/g
      )) {
        const parsed = parse(m[1])
        if (!parsed) continue
        const [prefix, name] = parsed
        // Template-literal stems like `i-lucide-${x}` end in '-'.
        if (name === '' || name.endsWith('-')) continue
        if (!icons.get(prefix)?.has(name)) problems.push(`${relative(SRC, file)}: ${m[1]}`)
      }
    }
    expect(problems).toEqual([])
  })
})
