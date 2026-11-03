import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { fileURLToPath } from 'url'

// Drift guard for `package.json` `dependencies` (WS16-20). Everything listed
// there ships inside the asar, so a package nothing loads is dead weight in
// every install and one more supply-chain surface. Four of them sat unnoticed
// until WS16-18 removed them by hand; this test makes the next one fail CI.
//
// Usage is read statically, like the curated-tool-menu guard reads registry
// sources, so the test runs in the node environment without electron. Test
// files are not scanned: a package only tests use belongs in devDependencies.
//
// An `external` entry in electron.vite.config.ts deliberately does NOT count as
// usage. It only says "don't bundle this", and it kept `@vue/compiler-sfc`
// listed long after its last importer was deleted.

/**
 * Runtime dependencies loaded by a path or computed name that the scanner
 * cannot see. Each needs a reason; a stale entry fails the guard.
 */
const DELIBERATE_RUNTIME_DEPS: ReadonlyMap<string, string> = new Map([
  [
    '@vscode/ripgrep',
    'pulls in the per-platform rg binary package, which SearchService resolves by a computed `@vscode/ripgrep-${platform}-${arch}` name'
  ],
  [
    'typescript',
    'serverPaths locates node_modules/typescript/lib/typescript.js by path as the tsserver for typescript-language-server'
  ]
])

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SOURCE_EXT = /\.(ts|mts|cts|vue|js|mjs|cjs)$/
const TEST_FILE = /\.(test|spec)\.[a-z]+$/

// Bare module specifiers in import/export-from, dynamic import(), require(),
// require.resolve(), and the LSP registry's resolvePackageFile/Dir() helpers.
// Relative ('./x') and absolute specifiers are skipped by the first character.
const SPECIFIER =
  /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\.resolve\s*\(\s*|\bresolvePackage(?:File|Dir)\s*\(\s*)['"`]([^'"`./][^'"`]*)['"`]/g

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '__tests__') {
        sourceFiles(join(dir, entry.name), out)
      }
    } else if (SOURCE_EXT.test(entry.name) && !TEST_FILE.test(entry.name)) {
      out.push(join(dir, entry.name))
    }
  }
  return out
}

/** `@scope/pkg/sub/path` -> `@scope/pkg`, `pkg/sub` -> `pkg`, `node:fs` -> `node:fs`. */
function packageName(specifier: string): string {
  const parts = specifier.split('/')
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
}

function referencedPackages(): Set<string> {
  const names = new Set<string>()
  for (const file of sourceFiles(join(ROOT, 'src'))) {
    for (const match of readFileSync(file, 'utf8').matchAll(SPECIFIER)) {
      names.add(packageName(match[1]))
    }
  }
  return names
}

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>
}
const dependencies = Object.keys(pkg.dependencies ?? {})

describe('runtime dependency hygiene', () => {
  const referenced = referencedPackages()

  it('finds the imports', () => {
    // Guards the scanner itself: if the regex or the walk breaks, every other
    // assertion here would pass vacuously on an empty set.
    expect(referenced.size).toBeGreaterThan(100)
    expect(referenced).toContain('electron')
    expect(referenced).toContain('better-sqlite3')
    expect(referenced).toContain('@modelcontextprotocol/sdk')
  })

  it('every dependency is loaded by src/ or deliberately allowed', () => {
    const unused = dependencies.filter(
      (name) => !referenced.has(name) && !DELIBERATE_RUNTIME_DEPS.has(name)
    )
    // Nothing under src/ (tests excluded) loads these. Remove the package, move
    // it to devDependencies if only tooling or tests use it, or add it to
    // DELIBERATE_RUNTIME_DEPS with the reason the scanner can't see it.
    expect(unused).toEqual([])
  })

  it('keeps @types/* out of dependencies', () => {
    expect(dependencies.filter((name) => name.startsWith('@types/'))).toEqual([])
  })

  it('has no stale DELIBERATE_RUNTIME_DEPS entries', () => {
    const missing = [...DELIBERATE_RUNTIME_DEPS.keys()].filter(
      (name) => !dependencies.includes(name)
    )
    expect(missing).toEqual([])
  })

  it('has no DELIBERATE_RUNTIME_DEPS entry the scanner already sees', () => {
    // An allowance for a package that is now imported normally is noise that
    // would hide the day the import goes away.
    const redundant = [...DELIBERATE_RUNTIME_DEPS.keys()].filter((name) => referenced.has(name))
    expect(redundant).toEqual([])
  })
})
