// Detect-only catalog: nothing is bundled. Per-entry `searchDirs` are load-bearing because a GUI
// app launched from a desktop entry does not inherit a login shell's PATH. Overlapping
// alternatives register only the preferred server found on disk; complementary servers are all
// registered, in preference order.

import fs from 'fs'
import os from 'os'
import path from 'path'
import type { LanguageServerConfig, RegistryOptions } from './serverRegistry'
import { findExecutable, findTypescriptLib } from './serverPaths'

// Where ecosystem tools end up that a login shell's PATH would find but a GUI session launched
// from a desktop entry would not.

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

export function catalogLanguageServers(options: RegistryOptions): LanguageServerConfig[] {
  const { appDir, home = os.homedir(), env = process.env, platform = process.platform } = options
  const servers: LanguageServerConfig[] = []
  const common = commonSearchDirs(home)
  const bundledTsLib = findTypescriptLib(appDir)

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

  // Alternatives: register whichever of basedpyright or pyright-langserver is found, preferring
  // basedpyright.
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

  // Alternatives: register whichever of intelephense or phpactor is found, preferring
  // intelephense.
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

  // Built on Volar: requires `initializationOptions.typescript.tsdk` to point at a TypeScript lib
  // directory (workspace first, Kleron's bundled copy as fallback).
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

  // Companion server: only activates in workspaces with a Tailwind config or dependency, and stays
  // quiet when not installed so it never masks a healthy primary server.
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

  // Shares `typescript` and `html` with non-Angular projects, so it is gated on an `angular.json`
  // workspace root.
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

  // Godot hosts its own server in the running editor: nothing is looked up on PATH and there is no
  // `unavailableReason`; "Godot is not running" is the `waiting` state. Default port 6005,
  // overridable in lsp.json. `.gdshader` is left out: the GDScript server returns nothing for
  // shader files.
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
