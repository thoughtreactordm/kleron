import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { catalogLanguageServers, hasTailwindInRoot } from './catalog'
import {
  resolveArgs,
  resolveInitializationOptions,
  type LanguageServerConfig,
  type RegistryOptions
} from './serverRegistry'

let root: string

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kleron-catalog-')))
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function makeExecutable(dir: string, name: string): void {
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  fs.writeFileSync(file, '#!/bin/sh\n')
  fs.chmodSync(file, 0o755)
}

function catalogWith(overrides: Partial<RegistryOptions> = {}): LanguageServerConfig[] {
  return catalogLanguageServers({
    appDir: process.cwd(),
    home: root,
    env: { PATH: '/nonexistent' },
    platform: 'linux',
    ...overrides
  })
}

function findById(servers: LanguageServerConfig[], id: string): LanguageServerConfig | undefined {
  return servers.find((s) => s.id === id)
}

describe('godot', () => {
  it('is a tcp entry on Godot’s own default port, with nothing to spawn', () => {
    const godot = findById(catalogWith(), 'godot')
    expect(godot?.transport).toEqual({ kind: 'tcp', host: '127.0.0.1', port: 6005 })
    expect(godot?.command).toBe('')
    expect(godot?.rootMarkers).toEqual(['project.godot'])
  })

  it('is never "not installed" — a closed port is `waiting`, not a broken install', () => {
    // Every other catalog entry gets an `unavailableReason` when its binary is
    // missing. Godot has no binary of its own to miss, so setting one would
    // make "the editor is not open yet" render as an error.
    const godot = findById(catalogWith(), 'godot')
    expect(godot?.unavailableReason).toBeUndefined()
    expect(godot?.installHint).toBeUndefined()
  })

  it('does not claim gdshader, which the GDScript server does not serve', () => {
    // Verified against Godot 4.7: shader files get no diagnostics, no symbols
    // and no completions. Claiming them would promise intelligence that never
    // arrives and would show "Godot waiting" on a file it will never answer for.
    const godot = findById(catalogWith(), 'godot')
    expect(godot?.languageIds).toEqual(['gdscript'])
  })

  it('names its peer so the waiting state says what to launch', () => {
    const godot = findById(catalogWith(), 'godot')
    expect(godot?.displayName).toBe('Godot')
    expect(godot?.peerLabel).toBe('the Godot editor')
    expect(godot?.notes).toMatch(/lsp\.json/)
  })

  it('is registered whether or not a godot binary exists on this machine', () => {
    // Detection is irrelevant: the user may run Godot from a flatpak, a
    // sandbox, or another machine on localhost. The port is the only contract.
    const withPath = catalogWith({ env: { PATH: root } })
    expect(findById(withPath, 'godot')).toBeDefined()
  })
})

describe('catalog source tagging', () => {
  it('tags every entry as catalog', () => {
    for (const config of catalogWith()) {
      expect(config.source).toBe('catalog')
    }
  })
})

describe('catalog entry count', () => {
  it('registers at least 11 servers (one per language ecosystem)', () => {
    const servers = catalogWith()
    expect(servers.length).toBeGreaterThanOrEqual(11)
  })
})

describe('unavailableReason when nothing is on PATH', () => {
  it('sets a human-readable reason on every spawned server when PATH is empty', () => {
    // Scoped to entries that spawn something. A `tcp` entry has no binary to
    // look for, so "not found" would be a false statement about it — its
    // absent peer is the `waiting` state instead.
    const spawned = catalogWith().filter(
      (config) => (config.transport?.kind ?? 'stdio') === 'stdio'
    )
    expect(spawned.length).toBeGreaterThan(0)

    for (const config of spawned) {
      expect(config.unavailableReason, config.id).toBeDefined()
      expect(config.unavailableReason, config.id).toMatch(/not found/)
    }
  })

  it('leaves connect-only servers alone — there is no binary to miss', () => {
    const connectOnly = catalogWith().filter((config) => config.transport?.kind === 'tcp')
    expect(connectOnly.length).toBeGreaterThan(0)

    for (const config of connectOnly) {
      expect(config.unavailableReason, config.id).toBeUndefined()
    }
  })
})

describe('gopls', () => {
  it('finds gopls in $GOPATH/bin', () => {
    const gopath = path.join(root, 'mygo')
    makeExecutable(path.join(gopath, 'bin'), 'gopls')

    const servers = catalogWith({ env: { PATH: '/nonexistent', GOPATH: gopath } })
    const gopls = findById(servers, 'gopls')

    expect(gopls).toBeDefined()
    expect(gopls!.unavailableReason).toBeUndefined()
    expect(gopls!.command).toBe(path.join(gopath, 'bin', 'gopls'))
    expect(gopls!.languageIds).toContain('go')
  })

  it('finds gopls in ~/go/bin when no GOPATH is set', () => {
    makeExecutable(path.join(root, 'go', 'bin'), 'gopls')

    const servers = catalogWith()
    const gopls = findById(servers, 'gopls')

    expect(gopls!.unavailableReason).toBeUndefined()
  })

  it('finds gopls in $GOBIN', () => {
    const gobin = path.join(root, 'custom-bin')
    makeExecutable(gobin, 'gopls')

    const servers = catalogWith({ env: { PATH: '/nonexistent', GOBIN: gobin } })
    const gopls = findById(servers, 'gopls')

    expect(gopls!.unavailableReason).toBeUndefined()
    expect(gopls!.command).toBe(path.join(gobin, 'gopls'))
  })

  it('serves go.mod and go.sum alongside go', () => {
    const gopls = findById(catalogWith(), 'gopls')
    expect(gopls!.languageIds).toEqual(expect.arrayContaining(['go', 'go.mod', 'go.sum']))
  })

  it('uses go.mod as a root marker', () => {
    const gopls = findById(catalogWith(), 'gopls')
    expect(gopls!.rootMarkers).toContain('go.mod')
  })
})

describe('python: basedpyright / pyright + ruff', () => {
  it('prefers basedpyright-langserver over pyright-langserver', () => {
    const bin = path.join(root, '.local', 'bin')
    makeExecutable(bin, 'basedpyright-langserver')
    makeExecutable(bin, 'pyright-langserver')

    const servers = catalogWith()
    const pyright = servers.find((s) => s.id === 'basedpyright' || s.id === 'pyright')

    expect(pyright).toBeDefined()
    expect(pyright!.id).toBe('basedpyright')
    expect(pyright!.command).toBe(path.join(bin, 'basedpyright-langserver'))
  })

  it('falls back to pyright-langserver when basedpyright is absent', () => {
    const bin = path.join(root, '.local', 'bin')
    makeExecutable(bin, 'pyright-langserver')

    const servers = catalogWith()
    const pyright = servers.find((s) => s.id === 'basedpyright' || s.id === 'pyright')

    expect(pyright).toBeDefined()
    expect(pyright!.id).toBe('pyright')
    expect(pyright!.command).toBe(path.join(bin, 'pyright-langserver'))
  })

  it('registers ruff separately from the type checker', () => {
    const servers = catalogWith()
    const ruff = findById(servers, 'ruff')

    expect(ruff).toBeDefined()
    expect(ruff!.languageIds).toContain('python')
    expect(ruff!.args).toEqual(['server'])
  })

  it('registers both pyright and ruff for python (they complement)', () => {
    const bin = path.join(root, '.local', 'bin')
    makeExecutable(bin, 'basedpyright-langserver')
    makeExecutable(bin, 'ruff')

    const servers = catalogWith()
    const pythonServers = servers.filter((s) => s.languageIds.includes('python'))

    expect(pythonServers.length).toBe(2)
    expect(pythonServers.map((s) => s.id)).toContain('basedpyright')
    expect(pythonServers.map((s) => s.id)).toContain('ruff')
  })
})

describe('php: intelephense / phpactor', () => {
  it('prefers intelephense over phpactor', () => {
    const bin = path.join(root, '.local', 'bin')
    makeExecutable(bin, 'intelephense')
    makeExecutable(bin, 'phpactor')

    const servers = catalogWith()
    const php = servers.filter((s) => s.languageIds.includes('php') && !s.optional)

    expect(php.length).toBe(1)
    expect(php[0].id).toBe('intelephense')
  })

  it('falls back to phpactor when intelephense is absent', () => {
    const bin = path.join(root, '.local', 'bin')
    makeExecutable(bin, 'phpactor')

    const servers = catalogWith()
    const php = servers.filter((s) => s.languageIds.includes('php') && !s.optional)

    expect(php.length).toBe(1)
    expect(php[0].id).toBe('phpactor')
    expect(php[0].unavailableReason).toBeUndefined()
  })

  it('shows an unavailable reason when neither is found', () => {
    const servers = catalogWith()
    const php = servers.filter((s) => s.languageIds.includes('php') && !s.optional)

    expect(php.length).toBe(1)
    expect(php[0].unavailableReason).toMatch(/not found/)
  })
})

describe('clangd', () => {
  it('serves c, cpp, and objective-c', () => {
    const clangd = findById(catalogWith(), 'clangd')
    expect(clangd!.languageIds).toEqual(expect.arrayContaining(['c', 'cpp', 'objective-c']))
  })

  it('uses compile_commands.json and CMakeLists.txt as root markers', () => {
    const clangd = findById(catalogWith(), 'clangd')
    expect(clangd!.rootMarkers).toContain('compile_commands.json')
    expect(clangd!.rootMarkers).toContain('CMakeLists.txt')
  })
})

describe('bash-language-server', () => {
  it('maps shell to shellscript for the LSP protocol', () => {
    const bash = findById(catalogWith(), 'bash-language-server')
    expect(bash!.languageIds).toContain('shell')
    expect(bash!.serverLanguageIds).toEqual({ shell: 'shellscript' })
  })

  it('uses start as its args', () => {
    const bash = findById(catalogWith(), 'bash-language-server')
    expect(bash!.args).toEqual(['start'])
  })
})

describe('taplo', () => {
  it('serves toml with lsp stdio args', () => {
    const taplo = findById(catalogWith(), 'taplo')
    expect(taplo!.languageIds).toContain('toml')
    expect(taplo!.args).toEqual(['lsp', 'stdio'])
  })
})

describe('yaml-language-server', () => {
  it('serves yaml with --stdio', () => {
    const yaml = findById(catalogWith(), 'yaml-language-server')
    expect(yaml!.languageIds).toContain('yaml')
    expect(yaml!.args).toEqual(['--stdio'])
  })
})

describe('svelteserver', () => {
  it('serves svelte with --stdio', () => {
    const svelte = findById(catalogWith(), 'svelteserver')
    expect(svelte!.languageIds).toEqual(['svelte'])
    expect(svelte!.args).toEqual(['--stdio'])
    expect(svelte!.installHint).toBe('npm i -g svelte-language-server')
  })
})

describe('astro-ls', () => {
  it('serves astro with --stdio and resolves typescript.tsdk per root', () => {
    const astro = findById(catalogWith(), 'astro-ls')
    expect(astro!.languageIds).toEqual(['astro'])
    expect(astro!.args).toEqual(['--stdio'])

    const wsRoot = path.join(root, 'astro-app')
    const tsLib = path.join(wsRoot, 'node_modules', 'typescript', 'lib')
    fs.mkdirSync(tsLib, { recursive: true })
    fs.writeFileSync(path.join(tsLib, 'typescript.js'), '')

    expect(resolveInitializationOptions(astro!, wsRoot)).toEqual({
      typescript: { tsdk: tsLib }
    })
  })
})

describe('tailwindcss-language-server', () => {
  it('is an optional companion gated on Tailwind presence in the workspace root', () => {
    const tw = findById(catalogWith(), 'tailwindcss-language-server')
    expect(tw!.optional).toBe(true)
    expect(tw!.languageIds).toContain('astro')
    expect(tw!.languageIds).toContain('svelte')
    expect(tw!.languageIds).toContain('tsx')
    expect(tw!.serverLanguageIds).toEqual({ jsx: 'javascriptreact', tsx: 'typescriptreact' })

    const plainDir = path.join(root, 'plain')
    fs.mkdirSync(plainDir, { recursive: true })
    expect(tw!.appliesToRoot!(plainDir)).toBe(false)

    const v3Dir = path.join(root, 'tw-v3')
    fs.mkdirSync(v3Dir, { recursive: true })
    fs.writeFileSync(path.join(v3Dir, 'tailwind.config.ts'), '')
    expect(hasTailwindInRoot(v3Dir)).toBe(true)

    const v4Dir = path.join(root, 'tw-v4')
    fs.mkdirSync(v4Dir, { recursive: true })
    fs.writeFileSync(
      path.join(v4Dir, 'package.json'),
      JSON.stringify({ devDependencies: { '@tailwindcss/vite': '^4.0.0' } })
    )
    expect(tw!.appliesToRoot!(v4Dir)).toBe(true)
  })
})

describe('ngserver', () => {
  it('gates on angular.json and passes workspace probe locations', () => {
    const ng = findById(catalogWith(), 'ngserver')
    expect(ng!.languageIds).toEqual(['typescript', 'html'])

    const plainDir = path.join(root, 'not-angular')
    fs.mkdirSync(plainDir, { recursive: true })
    expect(ng!.appliesToRoot!(plainDir)).toBe(false)

    const ngDir = path.join(root, 'angular-app')
    fs.mkdirSync(ngDir, { recursive: true })
    fs.writeFileSync(path.join(ngDir, 'angular.json'), '{}')
    expect(ng!.appliesToRoot!(ngDir)).toBe(true)

    const probe = path.join(ngDir, 'node_modules')
    expect(resolveArgs(ng!, ngDir)).toEqual([
      '--stdio',
      '--tsProbeLocations',
      probe,
      '--ngProbeLocations',
      probe
    ])
  })
})

describe('detection via PATH', () => {
  it('finds a server on PATH even without search dirs', () => {
    const bin = path.join(root, 'sysbin')
    makeExecutable(bin, 'clangd')

    const servers = catalogWith({ env: { PATH: bin } })
    const clangd = findById(servers, 'clangd')

    expect(clangd!.unavailableReason).toBeUndefined()
    expect(clangd!.command).toBe(path.join(bin, 'clangd'))
  })

  it('finds a server in ~/.local/bin for a GUI session with empty PATH', () => {
    makeExecutable(path.join(root, '.local', 'bin'), 'zls')

    const servers = catalogWith()
    const zls = findById(servers, 'zls')

    expect(zls!.unavailableReason).toBeUndefined()
    expect(zls!.command).toBe(path.join(root, '.local', 'bin', 'zls'))
  })
})

describe('integration with composeLanguageServers', () => {
  it('catalog entries appear in the composed registry', async () => {
    const { composeLanguageServers } = await import('./serverRegistry')
    const composed = composeLanguageServers({ appDir: process.cwd() })
    const ids = composed.map((s) => s.id)

    expect(ids).toContain('gopls')
    expect(ids).toContain('clangd')
    expect(ids).toContain('ruff')
  })

  it('catalog entries sit between builtins and user in compose order', async () => {
    const { composeLanguageServers } = await import('./serverRegistry')
    const composed = composeLanguageServers({ appDir: process.cwd() })

    const rustIdx = composed.findIndex((s) => s.id === 'rust-analyzer')
    const goplsIdx = composed.findIndex((s) => s.id === 'gopls')

    expect(rustIdx).toBeLessThan(goplsIdx)
  })
})
