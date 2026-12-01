import { readdirSync, readFileSync, statSync } from 'fs'
import { join, resolve } from 'path'
import type { Plugin } from 'vite'

/**
 * Iconify collections the production build trims to the icons the source
 * names (spec-codebase-hardening D5). `lucide` stays whole: widgets and
 * template-literal names (`i-lucide-${x}`) pick lucide icons at runtime, and a
 * name the scanner cannot see must never draw blank.
 */
export const SUBSET_COLLECTIONS = ['simple-icons', 'devicon-plain'] as const

/**
 * simple-icons / devicon-plain names the scanner cannot see — built at runtime
 * or arriving from outside the source tree. Add a name here, not a template
 * literal, when one is composed dynamically. Colon form (`simple-icons:x`):
 * the `i-simple-icons-x` class form draws blank.
 */
export const EXTRA_BUNDLED_ICONS: string[] = []

/** Repo-relative source directories whose icon names the build keeps. */
export const ICON_SCAN_DIRS = ['src/renderer', 'src/shared'] as const

/** Every non-test `.ts` / `.vue` source file under `dir`. */
export function iconSourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : iconSourceFiles(path)
    return /\.(ts|vue)$/.test(name) && !/\.(test|spec)\.ts$/.test(name) ? [path] : []
  })
}

/** Quoted literals and whitespace-separated class tokens that look like icon names. */
const ICON_TOKEN = /(?<=["'`\s])(i-[a-z0-9-]+|[a-z0-9-]+:[a-z0-9-]+)(?=["'`\s])/g

/** Every icon-shaped token in `text`, raw (`i-lucide-x`, `simple-icons:x`, …). */
export function iconTokens(text: string): string[] {
  return [...text.matchAll(ICON_TOKEN)].map((m) => m[1])
}

/**
 * `i-lucide-x` / `lucide:x` → [prefix, name] against the known `prefixes`
 * (longest first), or null when the token is not an icon name. An `i-` token
 * with no known prefix comes back as `['?', rest]` so a caller can flag it.
 */
export function parseIconToken(
  token: string,
  prefixes: readonly string[],
  alsoColon: readonly string[] = []
): [string, string] | null {
  const colon = /^([a-z0-9]+(?:-[a-z0-9]+)*):([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(token)
  if (colon) {
    const [, prefix, name] = colon
    return prefixes.includes(prefix) || alsoColon.includes(prefix) ? [prefix, name] : null
  }
  if (!token.startsWith('i-')) return null
  const rest = token.slice(2)
  const prefix = prefixes.find((p) => rest.startsWith(`${p}-`))
  return prefix ? [prefix, rest.slice(prefix.length + 1)] : ['?', rest]
}

interface IconifyJson {
  prefix: string
  icons: Record<string, unknown>
  aliases?: Record<string, { parent: string }>
  [key: string]: unknown
}

/**
 * `collection` cut down to `names`, keeping each alias's parent chain so an
 * aliased name still resolves. Names the collection lacks are skipped (the
 * bundledIcons test reports them).
 */
export function subsetCollection(collection: IconifyJson, names: Iterable<string>): IconifyJson {
  const icons: Record<string, unknown> = {}
  const aliases: Record<string, { parent: string }> = {}
  const add = (name: string, depth = 0): void => {
    if (depth > 8 || name in icons || name in aliases) return
    if (name in collection.icons) icons[name] = collection.icons[name]
    else if (collection.aliases?.[name]) {
      aliases[name] = collection.aliases[name]
      add(collection.aliases[name].parent, depth + 1)
    }
  }
  for (const name of names) add(name)
  // Metadata (`info`, `categories`, `chars`, …) never draws; keep only what
  // Iconify reads to render: prefix, icons, aliases and default dimensions.
  const { prefix, width, height, left, top } = collection
  return {
    prefix,
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
    ...(left !== undefined && { left }),
    ...(top !== undefined && { top }),
    icons,
    ...(Object.keys(aliases).length > 0 && { aliases })
  }
}

/** The names per subset collection that `roots` mention, plus {@link EXTRA_BUNDLED_ICONS}. */
export function scanSubsetIconNames(roots: readonly string[]): Map<string, Set<string>> {
  const prefixes = [...SUBSET_COLLECTIONS].sort((a, b) => b.length - a.length)
  const found = new Map<string, Set<string>>(SUBSET_COLLECTIONS.map((p) => [p, new Set()]))
  const tokens = [
    ...EXTRA_BUNDLED_ICONS,
    ...roots.flatMap((root) =>
      iconSourceFiles(root).flatMap((f) => iconTokens(readFileSync(f, 'utf8')))
    )
  ]
  for (const token of tokens) {
    const parsed = parseIconToken(token, prefixes)
    if (parsed && parsed[0] !== '?') found.get(parsed[0])?.add(parsed[1])
  }
  return found
}

const COLLECTION_JSON = new RegExp(`/@iconify-json/(${SUBSET_COLLECTIONS.join('|')})/icons\\.json$`)

/**
 * Production-only: serve `@iconify-json/{simple-icons,devicon-plain}/icons.json`
 * cut down to the icons {@link ICON_SCAN_DIRS} name (~7.5 MB → a few kB). Dev keeps the full
 * collections so a freshly typed icon draws without a restart.
 */
export function iconSubset(): Plugin {
  let names: Map<string, Set<string>> | null = null
  return {
    name: 'kleron-icon-subset',
    apply: 'build',
    enforce: 'pre',
    load(id) {
      const match = COLLECTION_JSON.exec(id.replace(/\\/g, '/').split('?')[0])
      if (!match) return null
      names ??= scanSubsetIconNames(ICON_SCAN_DIRS.map((d) => resolve(d)))
      const full = JSON.parse(readFileSync(id.split('?')[0], 'utf8')) as IconifyJson
      // Left as JSON text: vite's json plugin turns it into the module.
      return JSON.stringify(subsetCollection(full, names.get(match[1]) ?? []))
    }
  }
}
