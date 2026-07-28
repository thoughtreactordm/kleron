import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  configForLanguage,
  findNearestMarker,
  LANGUAGE_SERVERS,
  resolveWorkspaceRoot,
  sessionKey,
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
  languageIds: ['typescript', 'tsx', 'javascript', 'jsx'],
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
  it('is empty until WS15-8 wires the servers up', () => {
    // Not a placeholder assertion: while this holds, every language resolves to
    // "unavailable" and the editor behaves exactly as it did before WS15-6 —
    // which is what makes landing the machinery separately safe.
    expect(LANGUAGE_SERVERS).toEqual([])
  })
})

describe('configForLanguage', () => {
  it('finds the config that claims a language', () => {
    expect(configForLanguage('tsx', [RUST, TS])).toBe(TS)
    expect(configForLanguage('rust', [RUST, TS])).toBe(RUST)
  })

  it('returns null for a language nothing claims', () => {
    expect(configForLanguage('cobol', [RUST, TS])).toBeNull()
    expect(configForLanguage('rust')).toBeNull()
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
