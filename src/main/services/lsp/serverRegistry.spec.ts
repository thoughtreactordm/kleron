import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  builtinLanguageServers,
  composeLanguageServers,
  configsForLanguage,
  filterDisabledServers,
  findNearestMarker,
  mergeRegistries,
  rebuildLanguageServers,
  resolveArgs,
  resolveInitializationOptions,
  resolveWorkspaceRoot,
  serverLanguageId,
  sessionKey,
  _resetLanguageServers,
  RUST_SERVER_ID,
  TYPESCRIPT_SERVER_ID,
  VUE_SERVER_ID,
  type LanguageServerConfig
} from './serverRegistry'

const RUST: LanguageServerConfig = {
  id: 'rust-analyzer',
  command: 'rust-analyzer',
  args: [],
  languageIds: ['rust'],
  rootMarkers: ['Cargo.toml', '.git']
}

const TS: LanguageServerConfig = {
  id: 'typescript',
  command: 'typescript-language-server',
  args: ['--stdio'],
  languageIds: ['typescript', 'tsx', 'javascript', 'jsx', 'vue'],
  serverLanguageIds: { tsx: 'typescriptreact', jsx: 'javascriptreact' },
  rootMarkers: ['tsconfig.json', 'package.json', '.git']
}

const VUE: LanguageServerConfig = {
  id: 'vue',
  command: 'node',
  args: (root) => ['vue-language-server', `--tsdk=${root}/lib`],
  languageIds: ['vue'],
  rootMarkers: ['tsconfig.json', 'package.json', '.git']
}

let root: string

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-registry-')))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/** Create `relative` (a directory path) and drop `files` into it. */
function scaffold(relative: string, files: string[] = []): string {
  const dir = path.join(root, relative)
  fs.mkdirSync(dir, { recursive: true })
  for (const file of files) fs.writeFileSync(path.join(dir, file), '')
  return dir
}

describe('the shipped registry', () => {
  /** Build against this repo, which has all three JS servers installed. */
  function shipped(
    overrides: Partial<Parameters<typeof builtinLanguageServers>[0]> = {}
  ): LanguageServerConfig[] {
    return builtinLanguageServers({ appDir: process.cwd(), ...overrides })
  }

  it('serves TypeScript, Vue and Rust', () => {
    const ids = shipped().map((config) => config.id)
    expect(ids).toContain(TYPESCRIPT_SERVER_ID)
    expect(ids).toContain(VUE_SERVER_ID)
    expect(ids).toContain(RUST_SERVER_ID)
  })

  it('tags every builtin with its source', () => {
    for (const config of shipped()) expect(config.source).toBe('builtin')
  })

  it('leaves JSON, CSS and HTML to syntax and local completions', () => {
    // A spec decision, not an oversight: a server per markup language buys
    // little over CodeMirror's own grammars and costs three more processes.
    for (const language of ['json', 'css', 'html', 'markdown', 'yaml']) {
      expect(configsForLanguage(language, shipped())).toEqual([])
    }
  })

  it('puts Volar ahead of tsserver for .vue', () => {
    // Preference order, and the client relies on it: the first server to answer
    // a hover wins, and Volar is the one that knows which SFC block the cursor
    // is in.
    expect(configsForLanguage('vue', shipped()).map((config) => config.id)).toEqual([
      VUE_SERVER_ID,
      TYPESCRIPT_SERVER_ID
    ])
  })

  it('registers a missing rust-analyzer with a reason instead of dropping it', () => {
    // Dropping it would make `.rs` indistinguishable from `.json` — nothing
    // serves it, nothing to say. The reason is what the editor shows.
    const rust = shipped({ home: '/nonexistent', env: { PATH: '/nonexistent' } }).find(
      (config) => config.id === RUST_SERVER_ID
    )

    expect(rust).toBeDefined()
    expect(rust?.unavailableReason).toMatch(/rust-analyzer/)
  })

  it('roots Volar and tsserver identically, so hybrid mode can pair them', () => {
    const servers = shipped()
    const vue = servers.find((config) => config.id === VUE_SERVER_ID)
    const ts = servers.find((config) => config.id === TYPESCRIPT_SERVER_ID)

    expect(vue?.rootMarkers).toEqual(ts?.rootMarkers)
  })
})

describe('configsForLanguage', () => {
  it('finds every config that claims a language, in registry order', () => {
    expect(configsForLanguage('tsx', [RUST, VUE, TS])).toEqual([TS])
    expect(configsForLanguage('rust', [RUST, VUE, TS])).toEqual([RUST])
    expect(configsForLanguage('vue', [RUST, VUE, TS])).toEqual([VUE, TS])
  })

  it('returns nothing for a language nothing claims', () => {
    expect(configsForLanguage('cobol', [RUST, TS])).toEqual([])
  })
})

describe('per-root config values', () => {
  it('resolves args against the workspace root', () => {
    expect(resolveArgs(VUE, '/work/app')).toEqual(['vue-language-server', '--tsdk=/work/app/lib'])
    expect(resolveArgs(TS, '/work/app')).toEqual(['--stdio'])
  })

  it('leaves initializationOptions undefined when a config declares none', () => {
    expect(resolveInitializationOptions(TS, '/work/app')).toBeUndefined()
    expect(resolveInitializationOptions(RUST, '/work/app')).toBeUndefined()
  })

  it('translates Kleron language ids into the ones a server recognises', () => {
    // typescript-language-server ignores a document whose language id no loaded
    // plugin claims, so `tsx` has to reach it as `typescriptreact`.
    expect(serverLanguageId(TS, 'tsx')).toBe('typescriptreact')
    expect(serverLanguageId(TS, 'jsx')).toBe('javascriptreact')
    expect(serverLanguageId(TS, 'typescript')).toBe('typescript')
    expect(serverLanguageId(RUST, 'rust')).toBe('rust')
  })
})

describe('findNearestMarker', () => {
  it('walks up to the nearest directory holding the marker', () => {
    scaffold('crate', ['Cargo.toml'])
    const deep = scaffold('crate/src/nested')

    expect(findNearestMarker(deep, 'Cargo.toml')).toBe(path.join(root, 'crate'))
  })

  it('returns null rather than walking off the filesystem', () => {
    expect(findNearestMarker(scaffold('empty'), 'definitely-not-here.toml')).toBeNull()
  })
})

describe('resolveWorkspaceRoot', () => {
  it('roots a file at its nearest marker', () => {
    scaffold('crate', ['Cargo.toml'])
    const file = path.join(root, 'crate/src/main.rs')
    scaffold('crate/src')
    fs.writeFileSync(file, '')

    expect(resolveWorkspaceRoot(file, RUST, root)).toBe(path.join(root, 'crate'))
  })

  it('prefers the first marker in declaration order over the shallowest match', () => {
    // A Rust crate inside a JS monorepo: the crate's `Cargo.toml` is deeper than
    // the repo's `.git`, and a shallowest-wins rule would hand rust-analyzer the
    // whole monorepo. Marker order is how a config expresses that preference.
    scaffold('', ['package.json'])
    fs.mkdirSync(path.join(root, '.git'))
    const crate = scaffold('native/engine', ['Cargo.toml'])
    const file = path.join(crate, 'lib.rs')
    fs.writeFileSync(file, '')

    expect(resolveWorkspaceRoot(file, RUST, root)).toBe(crate)
  })

  it('falls back to the project root when no marker matches', () => {
    const file = path.join(scaffold('loose'), 'scratch.rs')
    fs.writeFileSync(file, '')

    expect(resolveWorkspaceRoot(file, RUST, root)).toBe(root)
  })

  it('falls back to the file’s own directory with no project open', () => {
    const dir = scaffold('orphan')
    const file = path.join(dir, 'scratch.rs')
    fs.writeFileSync(file, '')

    expect(resolveWorkspaceRoot(file, { ...RUST, rootMarkers: [] }, null)).toBe(dir)
  })

  it('accepts a directory as the input path', () => {
    const crate = scaffold('crate', ['Cargo.toml'])
    scaffold('crate/src')

    expect(resolveWorkspaceRoot(path.join(root, 'crate/src'), RUST, root)).toBe(crate)
  })
})

describe('sessionKey', () => {
  it('separates the same server in two workspaces', () => {
    expect(sessionKey('rust-analyzer', '/a')).not.toBe(sessionKey('rust-analyzer', '/b'))
    expect(sessionKey('rust-analyzer', '/a')).toBe(sessionKey('rust-analyzer', '/a'))
  })
})

describe('mergeRegistries', () => {
  it('concatenates disjoint sources in declaration order', () => {
    expect(mergeRegistries([VUE, TS], [RUST]).map((config) => config.id)).toEqual([
      'vue',
      'typescript',
      'rust-analyzer'
    ])
  })

  it('lets a later source override an earlier one by id, keeping the first slot', () => {
    // A `user` override of tsserver replaces its config but must not jump ahead of
    // Volar for `.vue` — the slot is preference order, and Volar was declared first.
    const userTs: LanguageServerConfig = { ...TS, command: 'my-tsserver', source: 'user' }
    const merged = mergeRegistries([VUE, TS], [userTs])

    expect(merged.map((config) => config.id)).toEqual(['vue', 'typescript'])
    expect(merged[1]).toBe(userTs)
    expect(configsForLanguage('vue', merged).map((config) => config.id)).toEqual([
      'vue',
      'typescript'
    ])
  })

  it('is empty for no sources', () => {
    expect(mergeRegistries()).toEqual([])
  })
})

describe('filterDisabledServers', () => {
  it('drops the servers whose id is disabled', () => {
    expect(filterDisabledServers([RUST, VUE, TS], ['vue']).map((config) => config.id)).toEqual([
      'rust-analyzer',
      'typescript'
    ])
  })

  it('removes every server when all are disabled', () => {
    expect(filterDisabledServers([RUST], ['rust-analyzer'])).toEqual([])
  })

  it('returns the registry unchanged when nothing is disabled', () => {
    expect(filterDisabledServers([RUST, TS], []).map((config) => config.id)).toEqual([
      'rust-analyzer',
      'typescript'
    ])
  })

  it('ignores a disabled id that no server carries', () => {
    expect(filterDisabledServers([RUST], ['gopls']).map((config) => config.id)).toEqual([
      'rust-analyzer'
    ])
  })
})

describe('composeLanguageServers', () => {
  it('includes builtins and catalog entries', () => {
    const composed = composeLanguageServers({ appDir: process.cwd() }).map((config) => config.id)
    expect(composed).toContain(TYPESCRIPT_SERVER_ID)
    expect(composed).toContain(VUE_SERVER_ID)
    expect(composed).toContain(RUST_SERVER_ID)
    expect(composed).toContain('gopls')
    expect(composed).toContain('clangd')
  })

  it('puts builtins before catalog entries', () => {
    const composed = composeLanguageServers({ appDir: process.cwd() }).map((config) => config.id)
    const rustIdx = composed.indexOf(RUST_SERVER_ID)
    const goplsIdx = composed.indexOf('gopls')
    expect(rustIdx).toBeLessThan(goplsIdx)
  })
})

describe('rebuildLanguageServers', () => {
  const savedPath = process.env.PATH

  afterEach(() => {
    process.env.PATH = savedPath
    _resetLanguageServers()
  })

  /** Install a fake `zls` into `dir`, the way the catalog would find it. */
  function installZls(dir: string): void {
    const file = path.join(dir, process.platform === 'win32' ? 'zls.exe' : 'zls')
    fs.writeFileSync(file, '')
    fs.chmodSync(file, 0o755)
  }

  const zlsFound = (registry: readonly LanguageServerConfig[]): boolean =>
    !registry.find((config) => config.id === 'zls')?.unavailableReason

  it('reuses the last PATH scan unless asked to rescan', () => {
    process.env.PATH = scaffold('bin')
    _resetLanguageServers()
    expect(zlsFound(rebuildLanguageServers())).toBe(false)

    installZls(path.join(root, 'bin'))
    expect(zlsFound(rebuildLanguageServers())).toBe(false)
    expect(zlsFound(rebuildLanguageServers({ rescan: true }))).toBe(true)
  })

  it('rescans by itself when PATH changes', () => {
    process.env.PATH = scaffold('empty')
    _resetLanguageServers()
    expect(zlsFound(rebuildLanguageServers())).toBe(false)

    installZls(scaffold('bin'))
    process.env.PATH = path.join(root, 'bin')
    expect(zlsFound(rebuildLanguageServers())).toBe(true)
  })
})
