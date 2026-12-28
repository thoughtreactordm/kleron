// Vue-only name resolution, the only Vue-specific logic on the renderer side. It is path-based,
// with no file I/O or SFC parsing, since an IPC round-trip to main is not worth it at v1.0. It
// fires only when the plugin left componentName unset.

import type { PreviewFrameworkAdapter, SourceBinding } from './index'

const VUE_EXT = /\.vue$/i

/**
 * Normalise both Windows (`\`) and POSIX (`/`) separators so the basename
 * extraction works regardless of which platform the vite plugin ran on.
 * vite-plugin-source-map emits absolute paths; Electron's main process can
 * be running on either platform.
 */
function splitPath(file: string): string[] {
  return file.split(/[\\/]/).filter((segment) => segment.length > 0)
}

function stripVueExtension(name: string): string {
  return name.replace(VUE_EXT, '')
}

/**
 * Leading digits are stripped because they cannot start a JS identifier; other non-alphanumeric
 * characters act as word separators.
 */
function toPascalCase(input: string): string {
  // Split on any run of non-alphanumeric characters OR on the boundary
  // between a lowercase/digit and an uppercase letter (to preserve
  // already-cased identifiers like `myButton`).
  const cleaned = input.replace(/^[^a-zA-Z]+/, '')
  if (cleaned.length === 0) return ''
  const parts = cleaned
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^a-zA-Z0-9]+/)
    .filter((part) => part.length > 0)
  return parts.map((part) => part[0].toUpperCase() + part.slice(1)).join('')
}

/**
 * Pull a component name out of the filename, honouring the `index.vue`
 * → parent-directory convention. Returns null when no usable identifier
 * can be derived (extremely rare, but possible with numeric-only names).
 */
function deriveComponentNameFromPath(file: string): string | null {
  const segments = splitPath(file)
  if (segments.length === 0) return null

  const lastSegment = segments[segments.length - 1]
  const bare = stripVueExtension(lastSegment)

  // `index.vue` → use the enclosing directory name as the component name.
  // Standard Vue convention for directory-per-component layouts.
  if (bare.toLowerCase() === 'index' && segments.length >= 2) {
    const parent = segments[segments.length - 2]
    const pascal = toPascalCase(parent)
    return pascal.length > 0 ? pascal : null
  }

  const pascal = toPascalCase(bare)
  return pascal.length > 0 ? pascal : null
}

/**
 * The Vue adapter. Registered by `initPreviewAdapters()` in `./index.ts`.
 * Only claims `.vue` files — TSX/JSX in a mixed project should fall
 * through to a future React adapter rather than being mis-classified here.
 */
export const vuePreviewAdapter: PreviewFrameworkAdapter = {
  framework: 'vue',

  canHandle(source: SourceBinding): boolean {
    return VUE_EXT.test(source.file)
  },

  async resolveComponentName(source: SourceBinding): Promise<string | null> {
    // The core seam already short-circuits when `source.componentName` is
    // set, but defence-in-depth: respect it here too in case this adapter
    // is ever called directly from a test or a future resolver path.
    if (source.componentName) return source.componentName
    return deriveComponentNameFromPath(source.file)
  }
}

// Test-only exports, not part of the public adapter contract. The pure path-parsing helpers are
// exposed so tests can run without a full SelectedElement fixture.

export const _internal = {
  splitPath,
  stripVueExtension,
  toPascalCase,
  deriveComponentNameFromPath
}
