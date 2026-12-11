// =============================================================================
// Known-server catalog — detect-only, bundle nothing
// =============================================================================
// Servers people actually run, found on PATH with sane defaults. A Go, Python
// or PHP developer opens their project and gets IntelliSense with zero config
// and zero download — the same detect-only line Helix and Zed land on.
//
// Every entry here is a `LanguageServerConfig` with `source: 'catalog'`. The
// composed registry is `builtins ++ catalog ++ user`, so a user's `lsp.json`
// can override any of these by id.
//
// PATH reality: a GUI app launched from a desktop entry does not inherit a
// login shell's PATH, so per-entry `searchDirs` are load-bearing — a gopls
// installed in `~/go/bin` must be found even when that directory is not on the
// GUI session's PATH.
//
// For languages where two servers complement each other (basedpyright + ruff),
// both are registered — declaration order is preference order for hover. For
// alternatives that overlap completely (basedpyright vs pyright-langserver,
// intelephense vs phpactor), only the preferred one found on disk is registered
// and the other is skipped entirely.
//
// Node only — no `electron` import — so it stays unit-testable.
// =============================================================================

import fs from 'fs'
import os from 'os'
import path from 'path'
import type { LanguageServerConfig, RegistryOptions } from './serverRegistry'
import { findExecutable, findTypescriptLib } from './serverPaths'

// ---------------------------------------------------------------------------
// Ecosystem search directories
// ---------------------------------------------------------------------------
// Where tools end up that a login shell's PATH would find but a GUI session
// launched from a .desktop entry would not.

function goSearchDirs(home: string = os.homedir(), env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: string[] = []
  if (env.GOBIN) dirs.push(env.GOBIN)
  const gopath = env.GOPATH ?? `${home}/go`
  dirs.push(`${gopath}/bin`)
  return dirs
}

function commonSearchDirs(home: string = os.homedir()): string[] {
  return [`${home}/.local/bin`]
}

const TAILWIND_CONFIG_FILES = [
  'tailwind.config.js',
  'tailwind.config.ts',
  'tailwind.config.mjs',
  'tailwind.config.cjs'
] as const

const TAILWIND_PACKAGES = [
  'tailwindcss',
  '@tailwindcss/vite',
  '@tailwindcss/postcss',
  '@tailwindcss/cli'
] as const

/** True when `root` has a Tailwind v3 config file or a Tailwind v3/v4 package.json dep. */
export function hasTailwindInRoot(root: string): boolean {
  if (TAILWIND_CONFIG_FILES.some((file) => fs.existsSync(path.join(root, file)))) return true
  const pkgPath = path.join(root, 'package.json')
  if (!fs.existsSync(pkgPath)) return false
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    return TAILWIND_PACKAGES.some((name) =>
      Boolean(pkg.dependencies?.[name] ?? pkg.devDependencies?.[name])
    )
  } catch {
    // Malformed or unreadable user package.json: treat as non-Tailwind rather than throwing.
    return false
  }
}

// ---------------------------------------------------------------------------
// Catalog builder
// ---------------------------------------------------------------------------

export function catalogLanguageServers(options: RegistryOptions): LanguageServerConfig[] {
  const { appDir, home = os.homedir(), env = process.env, platform = process.platform } = options
  const servers: LanguageServerConfig[] = []
  const common = commonSearchDirs(home)
  const bundledTsLib = findTypescriptLib(appDir)

  // ── gopls ────────────────────────────────────────────────────────────────
  {
    const searchDirs = goSearchDirs(home, env)
    const found = findExecutable('gopls', searchDirs, env, platform)
    servers.push({
      id: 'gopls',
      source: 'catalog',
      command: found ?? 'gopls',
      args: [],
      languageIds: ['go', 'go.mod', 'go.sum'],
      rootMarkers: ['go.mod', 'go.work', '.git'],
      unavailableReason: found ? undefined : 'gopls was not found on PATH or in $GOPATH/bin',
      installHint: 'go install golang.org/x/tools/gopls@latest'
    })
  }

  // ── Python type checking: basedpyright → pyright-langserver ─────────────
  // Alternatives — register whichever is found, preferring basedpyright.
  {
    const basedpyright = findExecutable('basedpyright-langserver', common, env, platform)
    const pyright = basedpyright
      ? null
      : findExecutable('pyright-langserver', common, env, platform)
    const found = basedpyright ?? pyright
    const id = basedpyright ? 'basedpyright' : 'pyright'

    servers.push({
      id,
      source: 'catalog',
      command: found ?? 'basedpyright-langserver',
      args: ['--stdio'],
      languageIds: ['python'],
      rootMarkers: ['pyproject.toml', 'pyrightconfig.json', 'setup.py', 'setup.cfg', '.git'],
      unavailableReason: found
        ? undefined
        : 'basedpyright-langserver (or pyright-langserver) was not found on PATH or in ~/.local/bin',
      installHint: basedpyright ? 'pip install basedpyright' : 'npm i -g pyright'
    })
  }

  // ── ruff — lint/format companion to pyright ──────────────────────────────
  {
    const found = findExecutable('ruff', common, env, platform)
    servers.push({
      id: 'ruff',
      source: 'catalog',
      command: found ?? 'ruff',
      args: ['server'],
      languageIds: ['python'],
      rootMarkers: ['pyproject.toml', 'ruff.toml', '.ruff.toml', '.git'],
      unavailableReason: found ? undefined : 'ruff was not found on PATH or in ~/.local/bin',
      installHint: 'pip install ruff'
    })
  }

  // ── PHP: intelephense → phpactor ─────────────────────────────────────────
  // Alternatives — register whichever is found, preferring intelephense.
  {
    const intelephense = findExecutable('intelephense', common, env, platform)
    const phpactor = intelephense ? null : findExecutable('phpactor', common, env, platform)
    const found = intelephense ?? phpactor

    if (intelephense || !phpactor) {
      servers.push({
        id: 'intelephense',
        source: 'catalog',
        command: found ?? 'intelephense',
        args: ['--stdio'],
        languageIds: ['php'],
        rootMarkers: ['composer.json', '.git'],
        unavailableReason: found
          ? undefined
          : 'intelephense (or phpactor) was not found on PATH or in ~/.local/bin',
        installHint: 'npm i -g intelephense'
      })
    } else {
      servers.push({
        id: 'phpactor',
        source: 'catalog',
        command: phpactor,
        args: ['language-server'],
        languageIds: ['php'],
        rootMarkers: ['composer.json', '.phpactor.json', '.phpactor.yml', '.git']
      })
    }
  }

  // ── clangd ───────────────────────────────────────────────────────────────
  {
    const found = findExecutable('clangd', common, env, platform)
    servers.push({
      id: 'clangd',
      source: 'catalog',
      command: found ?? 'clangd',
      args: [],
      languageIds: ['c', 'cpp', 'objective-c'],
      rootMarkers: ['compile_commands.json', 'CMakeLists.txt', '.clangd', '.git'],
      unavailableReason: found ? undefined : 'clangd was not found on PATH or in ~/.local/bin',
      installHint: 'https://clangd.llvm.org/installation'
    })
  }

  // ── lua-language-server ──────────────────────────────────────────────────
  {
    const found = findExecutable('lua-language-server', common, env, platform)
    servers.push({
      id: 'lua-language-server',
      source: 'catalog',
      command: found ?? 'lua-language-server',
      args: [],
      languageIds: ['lua'],
      rootMarkers: ['.luarc.json', '.luarc.jsonc', '.luacheckrc', '.git'],
      unavailableReason: found
        ? undefined
        : 'lua-language-server was not found on PATH or in ~/.local/bin',
      installHint: 'brew install lua-language-server'
    })
  }

  // ── zls ──────────────────────────────────────────────────────────────────
  {
    const found = findExecutable('zls', common, env, platform)
    servers.push({
      id: 'zls',
      source: 'catalog',
      command: found ?? 'zls',
      args: [],
      languageIds: ['zig'],
      rootMarkers: ['build.zig', 'build.zig.zon', '.git'],
      unavailableReason: found ? undefined : 'zls was not found on PATH or in ~/.local/bin',
      installHint: 'https://github.com/zigtools/zls/releases'
    })
  }

  // ── ruby-lsp ─────────────────────────────────────────────────────────────
  {
    const found = findExecutable('ruby-lsp', common, env, platform)
    servers.push({
      id: 'ruby-lsp',
      source: 'catalog',
      command: found ?? 'ruby-lsp',
      args: [],
      languageIds: ['ruby'],
      rootMarkers: ['Gemfile', '.ruby-version', '.git'],
      unavailableReason: found ? undefined : 'ruby-lsp was not found on PATH or in ~/.local/bin',
      installHint: 'gem install ruby-lsp'
    })
  }

  // ── bash-language-server ─────────────────────────────────────────────────
  {
    const found = findExecutable('bash-language-server', common, env, platform)
    servers.push({
      id: 'bash-language-server',
      source: 'catalog',
      command: found ?? 'bash-language-server',
      args: ['start'],
      languageIds: ['shell'],
      serverLanguageIds: { shell: 'shellscript' },
      rootMarkers: ['.git'],
      unavailableReason: found
        ? undefined
        : 'bash-language-server was not found on PATH or in ~/.local/bin',
      installHint: 'npm i -g bash-language-server'
    })
  }

  // ── taplo ────────────────────────────────────────────────────────────────
  {
    const found = findExecutable('taplo', common, env, platform)
    servers.push({
      id: 'taplo',
      source: 'catalog',
      command: found ?? 'taplo',
      args: ['lsp', 'stdio'],
      languageIds: ['toml'],
      rootMarkers: ['.git'],
      unavailableReason: found ? undefined : 'taplo was not found on PATH or in ~/.local/bin',
      installHint: 'cargo install taplo-cli --locked'
    })
  }

  // ── yaml-language-server ─────────────────────────────────────────────────
  {
    const found = findExecutable('yaml-language-server', common, env, platform)
    servers.push({
      id: 'yaml-language-server',
      source: 'catalog',
      command: found ?? 'yaml-language-server',
      args: ['--stdio'],
      languageIds: ['yaml'],
      rootMarkers: ['.git'],
      unavailableReason: found
        ? undefined
        : 'yaml-language-server was not found on PATH or in ~/.local/bin',
      installHint: 'npm i -g yaml-language-server'
    })
  }

  // ── Svelte (svelte-language-server) ──────────────────────────────────────
  {
    const found = findExecutable('svelteserver', common, env, platform)
    servers.push({
      id: 'svelteserver',
      source: 'catalog',
      displayName: 'Svelte',
      command: found ?? 'svelteserver',
      args: ['--stdio'],
      languageIds: ['svelte'],
      rootMarkers: [
        'svelte.config.js',
        'svelte.config.ts',
        'svelte.config.mjs',
        'svelte.config.cjs',
        'package.json',
        '.git'
      ],
      unavailableReason: found
        ? undefined
        : 'svelteserver was not found on PATH or in ~/.local/bin',
      installHint: 'npm i -g svelte-language-server'
    })
  }

  // ── Astro (@astrojs/language-server) ─────────────────────────────────────
  // Built on Volar: requires `initializationOptions.typescript.tsdk` to point
  // at a TypeScript lib directory (workspace first, Kleron's bundled copy as
  // fallback).
  {
    const found = findExecutable('astro-ls', common, env, platform)
    servers.push({
      id: 'astro-ls',
      source: 'catalog',
      displayName: 'Astro',
      command: found ?? 'astro-ls',
      args: ['--stdio'],
      languageIds: ['astro'],
      rootMarkers: [
        'astro.config.mjs',
        'astro.config.ts',
        'astro.config.js',
        'astro.config.cjs',
        'tsconfig.json',
        'jsconfig.json',
        'package.json',
        '.git'
      ],
      initializationOptions: (root: string) => ({
        typescript: { tsdk: findTypescriptLib(root) ?? bundledTsLib ?? '' }
      }),
      unavailableReason: found ? undefined : 'astro-ls was not found on PATH or in ~/.local/bin',
      installHint: 'npm i -g @astrojs/language-server'
    })
  }

  // ── Tailwind CSS (@tailwindcss/language-server) ──────────────────────────
  // Companion server: only activates in workspaces with a Tailwind config or
  // dependency, and stays quiet when not installed so it never masks a healthy
  // primary server.
  {
    const found = findExecutable('tailwindcss-language-server', common, env, platform)
    servers.push({
      id: 'tailwindcss-language-server',
      source: 'catalog',
      displayName: 'Tailwind CSS',
      command: found ?? 'tailwindcss-language-server',
      args: ['--stdio'],
      languageIds: [
        'html',
        'css',
        'scss',
        'sass',
        'javascript',
        'jsx',
        'typescript',
        'tsx',
        'vue',
        'svelte',
        'astro',
        'php'
      ],
      serverLanguageIds: { jsx: 'javascriptreact', tsx: 'typescriptreact' },
      rootMarkers: [
        'tailwind.config.js',
        'tailwind.config.ts',
        'tailwind.config.mjs',
        'tailwind.config.cjs',
        'package.json',
        '.git'
      ],
      appliesToRoot: hasTailwindInRoot,
      optional: true,
      unavailableReason: found
        ? undefined
        : 'tailwindcss-language-server was not found on PATH or in ~/.local/bin',
      installHint: 'npm i -g @tailwindcss/language-server'
    })
  }

  // ── Angular (@angular/language-server) ───────────────────────────────────
  // Shares `typescript` and `html` with non-Angular projects, so gated on an
  // `angular.json` workspace root.
  {
    const found = findExecutable('ngserver', common, env, platform)
    servers.push({
      id: 'ngserver',
      source: 'catalog',
      displayName: 'Angular',
      command: found ?? 'ngserver',
      args: (root: string) => {
        const probe = path.join(root, 'node_modules')
        return ['--stdio', '--tsProbeLocations', probe, '--ngProbeLocations', probe]
      },
      languageIds: ['typescript', 'html'],
      rootMarkers: ['angular.json', 'project.json', '.git'],
      appliesToRoot: (root: string) => fs.existsSync(path.join(root, 'angular.json')),
      unavailableReason: found ? undefined : 'ngserver was not found on PATH or in ~/.local/bin',
      installHint: 'npm i -g @angular/language-server'
    })
  }

  // ── Godot ────────────────────────────────────────────────────────────────
  // The one entry here with nothing to detect. Godot ships no separate server
  // binary: the *editor* hosts one and you connect to it, so there is no PATH
  // lookup to do and never an `unavailableReason` — "Godot is not running" is
  // the `waiting` state, not a broken install.
  //
  // Port 6005 is Godot's own default (Editor Settings → Network → Language
  // Server). Changing it there means overriding this entry from `lsp.json`,
  // which is why there is no settings key for it — the override path already
  // exists and covers every field, not just the port.
  //
  // Verified against Godot 4.7: plain TCP with standard `Content-Length`
  // framing, no WebSocket handshake (that was Godot 3.x). `.gdshader` is
  // deliberately absent — the server is the *GDScript* language server and
  // returns nothing at all for shader files (no diagnostics, no symbols, no
  // completions), so claiming it here would promise intelligence that never
  // arrives. Shaders still get highlighting from the `gdshader` grammar.
  servers.push({
    id: 'godot',
    source: 'catalog',
    displayName: 'Godot',
    peerLabel: 'the Godot editor',
    notes: 'Connects to the running Godot editor. Override in lsp.json if you changed its port.',
    transport: { kind: 'tcp', host: '127.0.0.1', port: 6005 },
    // Nothing is spawned, so there is no command — the same shape a tcp entry
    // in a user's `lsp.json` produces.
    command: '',
    args: [],
    languageIds: ['gdscript'],
    rootMarkers: ['project.godot']
  })

  return servers
}
