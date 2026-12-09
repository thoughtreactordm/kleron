// =============================================================================
// Preview — Supported-project detection
// =============================================================================
// Pure function over a worktree root. Reads package.json and config files to
// classify whether a folder is previewable (`web` / `unknown` / `native` /
// `none`), detect its framework label, and pick a default dev command.
// =============================================================================

import fs from 'fs'
import path from 'path'
import type { PreviewableKind, ProjectFramework, ProjectSupport } from '@shared/preview/preview'

export interface PackageJsonShape {
  name?: string
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

const VITE_CONFIG_NAMES = [
  'vite.config.ts',
  'vite.config.js',
  'vite.config.mts',
  'vite.config.mjs',
  'vite.config.cts',
  'vite.config.cjs'
] as const

export function readPackageJson(projectRoot: string): PackageJsonShape | null {
  const pkgPath = path.join(projectRoot, 'package.json')
  try {
    if (!fs.existsSync(pkgPath)) return null
    const raw = fs.readFileSync(pkgPath, 'utf8')
    return JSON.parse(raw) as PackageJsonShape
  } catch {
    // package.json unreadable or malformed in the user's project: detection falls back to null
    return null
  }
}

function hasViteConfig(projectRoot: string): boolean {
  return VITE_CONFIG_NAMES.some((name) => fs.existsSync(path.join(projectRoot, name)))
}

function depPresent(pkg: PackageJsonShape, name: string): boolean {
  return Boolean(pkg.dependencies?.[name] ?? pkg.devDependencies?.[name])
}

/**
 * Pick a dev command from package.json scripts. Prefers `dev`, falls back to
 * `start` then `serve`. Returns null when none are present — the renderer will
 * surface the manual-URL fallback.
 */
function pickDevCommand(pkg: PackageJsonShape | null): string | null {
  if (!pkg?.scripts) return null
  if (pkg.scripts['dev']) return 'npm run dev'
  if (pkg.scripts['start']) return 'npm start'
  if (pkg.scripts['serve']) return 'npm run serve'
  return null
}

// ── Previewability (WS18-6, spec D1) ────────────────────────────────────────

/** Deps whose dev command launches a native Electron window. */
const ELECTRON_DEPS = [
  'electron',
  'electron-vite',
  'electron-forge',
  '@electron-forge/cli',
  'electron-builder'
] as const

const ELECTRON_VITE_CONFIG_NAMES = VITE_CONFIG_NAMES.map((name) => `electron.${name}`)

/** Deps that mark a folder as a web app served by a dev server. */
const WEB_DEPS = [
  'vite',
  'next',
  'nuxt',
  'astro',
  '@sveltejs/kit',
  'react-scripts',
  '@angular/cli',
  '@vue/cli-service',
  'webpack-dev-server',
  'parcel',
  'gatsby',
  '@remix-run/dev',
  'vitepress',
  '@docusaurus/core'
] as const

export interface Previewability {
  previewable: PreviewableKind
  /** Why, when not `web`; null keeps the capability reason. */
  reason: string | null
}

/**
 * Pure previewability classification over a package.json and a file-exists
 * probe (relative to the folder). Native beats web: an electron-vite renderer
 * needs its preload and won't run standalone.
 */
export function classifyPreviewability(
  pkg: PackageJsonShape | null,
  hasFile: (relPath: string) => boolean
): Previewability {
  const deps = { ...pkg?.dependencies, ...pkg?.devDependencies }
  const electronDep = ELECTRON_DEPS.find((name) => name in deps)
  if (electronDep || ELECTRON_VITE_CONFIG_NAMES.some(hasFile)) {
    return {
      previewable: 'native',
      reason: `Electron desktop app (${electronDep ?? 'electron.vite.config'}) — its dev command opens a native window, not a web page the preview can load.`
    }
  }
  if (Object.keys(deps).some((name) => name.startsWith('@tauri-apps/')) || hasFile('src-tauri')) {
    return {
      previewable: 'native',
      reason:
        'Tauri desktop app — its dev command opens a native window, not a web page the preview can load.'
    }
  }

  const devCommand = pickDevCommand(pkg)
  if (!devCommand) {
    return {
      previewable: 'none',
      reason: pkg
        ? 'No dev, start or serve script in package.json — there is nothing to run.'
        : 'No package.json — there is no dev command to run.'
    }
  }

  const webSignal =
    WEB_DEPS.some((name) => name in deps) ||
    VITE_CONFIG_NAMES.some(hasFile) ||
    hasFile('index.html')
  if (webSignal) return { previewable: 'web', reason: null }
  return {
    previewable: 'unknown',
    reason: `"${devCommand}" exists, but nothing marks this folder as a web app (no Vite, Next, Nuxt or similar dependency).`
  }
}

/**
 * Synchronous core. The exported `detectSupport` wraps this in a Promise to
 * match the spec interface — IO is small and fully on-disk so a sync read is
 * fine, but downstream callers always await.
 */
export function detectSupportSync(projectRoot: string): ProjectSupport {
  const pkg = readPackageJson(projectRoot)
  const base = detectFramework(projectRoot, pkg)
  const { previewable, reason } = classifyPreviewability(pkg, (rel) =>
    fs.existsSync(path.join(projectRoot, rel))
  )
  return { ...base, previewable, reason: reason ?? base.reason }
}

/** Framework and dev-command detection; previewability is layered on top. */
function detectFramework(
  projectRoot: string,
  pkg: PackageJsonShape | null
): Omit<ProjectSupport, 'previewable'> {
  if (!pkg) {
    const hasIndexHtml = fs.existsSync(path.join(projectRoot, 'index.html'))
    return {
      framework: hasIndexHtml ? 'static-html' : 'unknown',
      reason: hasIndexHtml
        ? 'No package.json found, but index.html is present.'
        : 'No package.json or index.html found. Use manual URL entry to point at a running server.',
      devCommand: null
    }
  }

  const devCommand = pickDevCommand(pkg)
  const isVite = hasViteConfig(projectRoot) || depPresent(pkg, 'vite')

  let framework: ProjectFramework = devCommand ? 'node-server' : 'unknown'
  let reason = devCommand
    ? `Web project detected (runs via "${devCommand}").`
    : 'No dev/start/serve script found. Use manual URL entry to point at a running server.'

  if (depPresent(pkg, 'nuxt')) {
    framework = 'nuxt'
    reason = 'Nuxt detected.'
  } else if (depPresent(pkg, 'next')) {
    framework = 'next'
    reason = 'Next.js detected.'
  } else if (depPresent(pkg, 'astro')) {
    framework = 'astro'
    reason = 'Astro detected.'
  } else if (depPresent(pkg, '@sveltejs/kit') || (isVite && depPresent(pkg, 'svelte'))) {
    framework = 'svelte-kit'
    reason = 'Svelte detected.'
  } else if (isVite && (depPresent(pkg, 'vue') || depPresent(pkg, '@vitejs/plugin-vue'))) {
    framework = 'vue-vite'
    reason = 'Vite + Vue detected.'
  } else if (isVite && (depPresent(pkg, 'react') || depPresent(pkg, '@vitejs/plugin-react'))) {
    framework = 'react-vite'
    reason = 'Vite + React detected.'
  } else if (isVite) {
    framework = 'unknown'
    reason = 'Vite project detected.'
  }

  return { framework, reason, devCommand }
}

/**
 * Pure detection over a worktree root.
 *
 * Pure: no caching, no side effects on the manager. Safe to call repeatedly.
 */
export async function detectSupport(projectRoot: string): Promise<ProjectSupport> {
  return detectSupportSync(projectRoot)
}
