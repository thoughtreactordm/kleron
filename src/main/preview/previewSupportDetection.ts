// =============================================================================
// Phase X — Preview Mode — Supported-project detection
// =============================================================================
// Pure function over a worktree root. Reads package.json + vite.config.* and
// classifies the project into one of the ProjectMode buckets per WS-A §6.4 /
// resolved OQ#2 (capability-based, not gate-based).
//
// v1.0 returns:
//   - 'full'         only for vue-vite (Vite + @vitejs/plugin-vue or vue dep)
//   - 'beta'         for other Vite-based frameworks (react-vite, astro)
//   - 'preview-only' for anything else with a runnable dev/start command
//
// Run is never blocked by mode. Mode controls which Preview Mode features
// light up once the preview is mounted. Silent failure is forbidden — every
// non-`full` outcome carries a human-readable `reason` and a clear list of
// disabled capabilities so the renderer can explain what the user is losing.
//
// Reference: WS-A — Preview Session Layer §Architecture (`ProjectSupport`),
// §Deliverables (previewSupportDetection.ts), §Exit criteria #2.
// =============================================================================

import fs from 'fs'
import path from 'path'
import type {
  PreviewableKind,
  ProjectBundler,
  ProjectCapabilities,
  ProjectMode,
  ProjectSupport
} from '@shared/preview/preview'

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

const TAILWIND_CONFIG_NAMES = [
  'tailwind.config.ts',
  'tailwind.config.js',
  'tailwind.config.mjs',
  'tailwind.config.cjs'
] as const

/** Capability presets keyed off mode. Centralized so the renderer doesn't have to know the rules. */
function capabilitiesFor(mode: ProjectMode): ProjectCapabilities {
  switch (mode) {
    case 'full':
      return {
        picker: true,
        liveEdit: true,
        insights: true,
        playwrightSuite: true,
        playwrightLiveAssertion: true,
        detachedDevtools: true
      }
    case 'beta':
      // Beta still has no source-mapping adapter wired end-to-end, so picker
      // and liveEdit are off until the framework's adapter validates. Insights
      // and Playwright work against any URL.
      return {
        picker: false,
        liveEdit: false,
        insights: true,
        playwrightSuite: true,
        playwrightLiveAssertion: true,
        detachedDevtools: true
      }
    case 'preview-only':
      return {
        picker: false,
        liveEdit: false,
        insights: true,
        playwrightSuite: true,
        playwrightLiveAssertion: true,
        detachedDevtools: true
      }
  }
}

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

function hasTailwindConfig(projectRoot: string): boolean {
  return TAILWIND_CONFIG_NAMES.some((name) => fs.existsSync(path.join(projectRoot, name)))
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

/**
 * Detect Tailwind by config file presence OR by dependency declaration.
 * Surfaced for downstream WS-G capture packager / WS-H hybrid bundle
 * (resolved 2026-04-09 in WS-A spec).
 */
function detectTailwind(projectRoot: string, pkg: PackageJsonShape | null): boolean {
  if (hasTailwindConfig(projectRoot)) return true
  if (pkg && (depPresent(pkg, 'tailwindcss') || depPresent(pkg, '@tailwindcss/vite'))) return true
  return false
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
  const base = detectCapabilities(projectRoot, pkg)
  const { previewable, reason } = classifyPreviewability(pkg, (rel) =>
    fs.existsSync(path.join(projectRoot, rel))
  )
  return { ...base, previewable, reason: reason ?? base.reason }
}

/** Capability detection (mode, framework, bundler); previewability is layered on top. */
function detectCapabilities(
  projectRoot: string,
  pkg: PackageJsonShape | null
): Omit<ProjectSupport, 'previewable'> {
  const viteConfigPresent = hasViteConfig(projectRoot)
  const tailwindPresent = detectTailwind(projectRoot, pkg)

  // No package.json — best we can offer is preview-only IF there's an index.html
  // they could serve manually. Otherwise mark unknown with no devCommand and let
  // the renderer steer the user toward manual URL entry.
  if (!pkg) {
    const hasIndexHtml = fs.existsSync(path.join(projectRoot, 'index.html'))
    return {
      mode: 'preview-only',
      framework: hasIndexHtml ? 'static-html' : 'unknown',
      bundler: 'none',
      reason: hasIndexHtml
        ? 'No package.json found, but index.html is present — preview only.'
        : 'No package.json or index.html found. Preview Mode features are disabled; use manual URL entry to point at a running server.',
      devCommand: null,
      capabilities: capabilitiesFor('preview-only'),
      tailwindPresent
    }
  }

  const devCommand = pickDevCommand(pkg)

  // Vite-based detection — bundler is the gate for any non-preview-only mode.
  const viteAsDep = depPresent(pkg, 'vite')
  const isVite = viteConfigPresent || viteAsDep

  if (isVite) {
    const bundler: ProjectBundler = 'vite'

    // Vue + Vite → full Preview Mode (only path that returns 'full' in v1.0).
    const hasVueDep = depPresent(pkg, 'vue')
    const hasVuePlugin = depPresent(pkg, '@vitejs/plugin-vue')
    if (hasVueDep || hasVuePlugin) {
      return {
        mode: 'full',
        framework: 'vue-vite',
        bundler,
        reason: 'Vite + Vue 3 detected. Full Preview Mode features available.',
        devCommand,
        capabilities: capabilitiesFor('full'),
        tailwindPresent
      }
    }

    // React + Vite → beta. Adapter doesn't exist yet end-to-end.
    const hasReact = depPresent(pkg, 'react') || depPresent(pkg, '@vitejs/plugin-react')
    if (hasReact) {
      return {
        mode: 'beta',
        framework: 'react-vite',
        bundler,
        reason:
          'Vite + React detected. Preview Mode runs in beta — preview, insights, and verification work, but the picker and live edit require a React source-mapping adapter (planned for v1.5).',
        devCommand,
        capabilities: capabilitiesFor('beta'),
        tailwindPresent
      }
    }

    // Astro is also Vite under the hood. Astro adapter is v1.5.
    const hasAstro = depPresent(pkg, 'astro')
    if (hasAstro) {
      return {
        mode: 'beta',
        framework: 'astro',
        bundler,
        reason:
          'Astro (Vite) detected. Preview Mode runs in beta — preview, insights, and verification work, but the picker and live edit require an Astro source-mapping adapter (planned for v1.5).',
        devCommand,
        capabilities: capabilitiesFor('beta'),
        tailwindPresent
      }
    }

    // SvelteKit / unknown Vite framework. Still preview-only since we can't
    // reliably attribute selections to source without a framework adapter.
    if (depPresent(pkg, '@sveltejs/kit') || depPresent(pkg, 'svelte')) {
      return {
        mode: 'preview-only',
        framework: 'svelte-kit',
        bundler,
        reason:
          'Vite + Svelte detected. Preview Mode features (picker, live edit) require a Svelte source-mapping adapter — not available in v1.0. Preview, insights, and verification still work.',
        devCommand,
        capabilities: capabilitiesFor('preview-only'),
        tailwindPresent
      }
    }

    return {
      mode: 'preview-only',
      framework: 'unknown',
      bundler,
      reason:
        'Vite detected without a known framework adapter. Preview, insights, and verification still work. Preview Mode features (picker, live edit) require a framework adapter.',
      devCommand,
      capabilities: capabilitiesFor('preview-only'),
      tailwindPresent
    }
  }

  // Non-Vite frameworks — runnable as preview, no Preview Mode features.
  const hasNext = depPresent(pkg, 'next')
  if (hasNext) {
    return {
      mode: 'preview-only',
      framework: 'next',
      bundler: 'turbopack',
      reason:
        'Next.js detected. Preview, insights, and verification work, but Preview Mode features (picker, live edit) require Vite + a framework adapter — not available in v1.0.',
      devCommand,
      capabilities: capabilitiesFor('preview-only'),
      tailwindPresent
    }
  }

  const hasNuxt = depPresent(pkg, 'nuxt')
  if (hasNuxt) {
    return {
      mode: 'preview-only',
      framework: 'nuxt',
      bundler: 'vite', // Nuxt 3 is Vite under the hood, but we don't expose its Vite plugins
      reason:
        'Nuxt detected. Preview, insights, and verification work, but Preview Mode picker and live edit require the Vue/Vite plugin chain — Nuxt adapter is planned for v1.5.',
      devCommand,
      capabilities: capabilitiesFor('preview-only'),
      tailwindPresent
    }
  }

  // Generic Node-served project (express, fastify, plain http, etc.) or
  // anything we don't recognize. Preview-only, no Preview Mode features.
  return {
    mode: 'preview-only',
    framework: devCommand ? 'node-server' : 'unknown',
    bundler: 'unknown',
    reason: devCommand
      ? `Unrecognized project type. Preview, insights, and verification work via "${devCommand}", but Preview Mode features (picker, live edit) require Vite + a supported framework.`
      : 'Unrecognized project type and no dev/start/serve script found. Use manual URL entry to point at a running server.',
    devCommand,
    capabilities: capabilitiesFor('preview-only'),
    tailwindPresent
  }
}

/**
 * Pure detection over a worktree root. Returns a `ProjectSupport` capability
 * descriptor that the BUILD shell uses to choose between empty / unsupported
 * (preview-only) / beta / full UI states.
 *
 * Pure: no caching, no side effects on the manager. Safe to call repeatedly.
 */
export async function detectSupport(projectRoot: string): Promise<ProjectSupport> {
  return detectSupportSync(projectRoot)
}
