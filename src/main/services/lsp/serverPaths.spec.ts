import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  executableCandidates,
  findExecutable,
  findTypescriptLib,
  nodeModulesRoots,
  nodeRuntime,
  resolvePackageDir,
  resolvePackageFile,
  rustAnalyzerSearchDirs,
  unpackedPath
} from './serverPaths'

let root: string

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-paths-')))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function write(relative: string, contents = ''): string {
  const target = path.join(root, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, contents)
  return target
}

describe('nodeRuntime', () => {
  it('runs a bundled server through Electron rather than assuming a node on PATH', () => {
    // A packaged Kleron has no business requiring the user to have installed
    // Node; its own binary is a Node of a known version that is always there.
    expect(nodeRuntime('/opt/kleron/kleron')).toEqual({
      command: '/opt/kleron/kleron',
      env: { ELECTRON_RUN_AS_NODE: '1' }
    })
  })
})

describe('unpackedPath', () => {
  it('redirects an in-archive path to the unpacked copy', () => {
    // The servers are spawned as separate processes, which cannot read an asar —
    // only Electron's patched `fs` can, and a child process does not have it.
    expect(unpackedPath('/apps/kleron/resources/app.asar/node_modules/typescript/lib')).toBe(
      '/apps/kleron/resources/app.asar.unpacked/node_modules/typescript/lib'
    )
  })

  it('leaves a path that is not in an archive alone', () => {
    expect(unpackedPath('/home/dev/kleron/node_modules/typescript')).toBe(
      '/home/dev/kleron/node_modules/typescript'
    )
  })
})

describe('nodeModulesRoots', () => {
  // `nodeModulesRoots` resolves its start directory, which on Windows prefixes
  // the current drive, so expectations are resolved the same way.
  it('walks up, nearest first', () => {
    const roots = nodeModulesRoots('/a/b/c')
    expect(roots.slice(0, 3)).toEqual([
      path.resolve('/a/b/c', 'node_modules'),
      path.resolve('/a/b', 'node_modules'),
      path.resolve('/a', 'node_modules')
    ])
  })

  it('offers the unpacked twin alongside each archive path', () => {
    const roots = nodeModulesRoots('/apps/resources/app.asar/out/main')
    expect(roots).toContain(path.resolve('/apps/resources/app.asar/node_modules'))
    expect(roots).toContain(path.resolve('/apps/resources/app.asar.unpacked/node_modules'))
  })

  it('terminates at the filesystem root', () => {
    expect(nodeModulesRoots('/').length).toBeLessThan(4)
  })
})

describe('resolvePackageFile', () => {
  it('finds a package in an ancestor node_modules', () => {
    const entry = write('node_modules/typescript-language-server/lib/cli.mjs')
    write('src/deep/nested/placeholder')

    expect(
      resolvePackageFile(
        'typescript-language-server',
        'lib/cli.mjs',
        path.join(root, 'src/deep/nested')
      )
    ).toBe(entry)
  })

  it('prefers the nearest one', () => {
    write('node_modules/pkg/index.js')
    const nearer = write('app/node_modules/pkg/index.js')

    expect(resolvePackageFile('pkg', 'index.js', path.join(root, 'app'))).toBe(nearer)
  })

  it('returns null when nothing has it', () => {
    expect(resolvePackageFile('nope', 'index.js', root)).toBeNull()
  })
})

describe('resolvePackageDir', () => {
  it('resolves a scoped package to its directory', () => {
    write('node_modules/@vue/typescript-plugin/package.json', '{}')

    expect(resolvePackageDir('@vue/typescript-plugin', root)).toBe(
      path.join(root, 'node_modules/@vue/typescript-plugin')
    )
  })
})

describe('findTypescriptLib', () => {
  it('walks up rather than checking the given directory alone', () => {
    // A monorepo package roots at its own `tsconfig.json` but hoists TypeScript
    // to the repository root — "this workspace has none" would be wrong there.
    write('node_modules/typescript/lib/typescript.js')
    write('packages/app/tsconfig.json', '{}')

    expect(findTypescriptLib(path.join(root, 'packages/app'))).toBe(
      path.join(root, 'node_modules/typescript/lib')
    )
  })

  it('requires the file both servers actually load, not just the directory', () => {
    fs.mkdirSync(path.join(root, 'node_modules/typescript/lib'), { recursive: true })

    expect(findTypescriptLib(root)).toBeNull()
  })
})

describe('executableCandidates', () => {
  // Candidates follow the target platform's rules, so these expectations are
  // literal whichever OS runs the suite.
  it('searches the extra directories before PATH', () => {
    const candidates = executableCandidates(
      'rust-analyzer',
      ['/home/dev/.cargo/bin'],
      { PATH: '/usr/bin:/usr/local/bin' },
      'linux'
    )

    expect(candidates).toEqual([
      '/home/dev/.cargo/bin/rust-analyzer',
      '/usr/bin/rust-analyzer',
      '/usr/local/bin/rust-analyzer'
    ])
  })

  it('crosses each directory with PATHEXT on Windows', () => {
    // A bare name is not executable there, so `rust-analyzer` alone would never
    // be found however well installed it is.
    const candidates = executableCandidates(
      'rust-analyzer',
      [],
      { PATH: 'C:\\bin', PATHEXT: '.EXE;.CMD' },
      'win32'
    )

    expect(candidates).toEqual(['C:\\bin\\rust-analyzer.EXE', 'C:\\bin\\rust-analyzer.CMD'])
  })
})

describe('findExecutable', () => {
  it('returns the first candidate that exists', () => {
    const binary = write('cargo/bin/rust-analyzer')
    // The POSIX lookup requires the execute bit, as a real install has.
    fs.chmodSync(binary, 0o755)

    expect(
      findExecutable('rust-analyzer', [path.join(root, 'cargo/bin')], { PATH: '' }, 'linux')
    ).toBe(binary)
  })

  it('returns null when it is nowhere', () => {
    expect(findExecutable('rust-analyzer', [], { PATH: root }, 'linux')).toBeNull()
  })
})

describe('rustAnalyzerSearchDirs', () => {
  it('covers the cargo shim and every rustup toolchain', () => {
    // `~/.cargo/bin` is on PATH for a shell that sourced the cargo env but not
    // for an app launched from a desktop entry, which is the case that made the
    // old bare `spawn('rust-analyzer')` claim it was not installed.
    fs.mkdirSync(path.join(root, '.rustup/toolchains/stable-x86_64-unknown-linux-gnu/bin'), {
      recursive: true
    })
    fs.mkdirSync(path.join(root, '.rustup/toolchains/nightly-x86_64-unknown-linux-gnu/bin'), {
      recursive: true
    })

    const dirs = rustAnalyzerSearchDirs(root)

    expect(dirs[0]).toBe(path.join(root, '.cargo/bin'))
    expect(dirs).toContain(
      path.join(root, '.rustup/toolchains/stable-x86_64-unknown-linux-gnu/bin')
    )
    expect(dirs).toContain(
      path.join(root, '.rustup/toolchains/nightly-x86_64-unknown-linux-gnu/bin')
    )
  })

  it('still offers the cargo shim with no rustup installed', () => {
    expect(rustAnalyzerSearchDirs(path.join(root, 'nowhere'))).toEqual([
      path.join(root, 'nowhere/.cargo/bin')
    ])
  })
})
