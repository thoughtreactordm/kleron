// =============================================================================
// Phase X — Preview Mode — Vue framework adapter (WS-C)
// =============================================================================
// The ONLY place Vue-specific resolution logic lives on the renderer side.
// If you're tempted to add Vue knowledge anywhere else in the renderer
// preview path — the store, the composable, the IPC layer, the PickerHud —
// stop and put it here instead. This is a hard review rule from charter
// §6.4 and the WS-C spec §Framework-agnostic from day one.
//
// # What this adapter resolves
//
// Given a `data-allurbase-source` binding `{ file, line, column }` that
// points into a `.vue` SFC, derive a human-readable component name for
// the picker HUD, handoff payloads, and source-jump breadcrumb.
//
// The vite-plugin-source-map plugin MAY emit `componentName` directly in
// the binding attribute (when its SFC parse can extract one from
// `defineOptions({ name })` or a `<script>`-level `export default { name }`).
// When it does, the core seam short-circuits before we run — see
// `resolveComponentName` in `./index.ts`. This adapter only fires for
// bindings where the plugin left `componentName` unset, which is the
// common case for the simple `<script setup>` style where the component
// name is implicit from the filename.
//
// # Derivation rules (v1.0)
//
// Pure path-based lookup. No file I/O, no SFC parsing — that would require
// an IPC round-trip to main and the v1.0 value isn't worth it. The rules
// mirror Vue's own filename-to-component-name heuristics:
//
//   1. Strip directories, take the basename without extension.
//   2. If the basename is `index`, recurse one level up and use the
//      enclosing directory name instead (standard Vue `index.vue` pattern).
//   3. Convert kebab-case or snake_case to PascalCase.
//   4. Preserve already-PascalCase names unchanged.
//   5. Drop leading non-letter characters; return null if nothing is left.
//
// v1.5+ improvements (SFC parsing for `defineOptions`, re-exports, etc.)
// slot in behind the same `resolveComponentName` return contract — callers
// never need to change.
//
// References:
//   - WS-C — CDP Bridge & Selection Store §Framework-agnostic from day one
//   - Phase X Charter §6.4
// =============================================================================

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

/** Strip the `.vue` extension, case-insensitively. */
function stripVueExtension(name: string): string {
  return name.replace(VUE_EXT, '')
}

/**
 * Convert an arbitrary identifier fragment to PascalCase. Handles:
 *   - kebab-case    → `my-button`    → `MyButton`
 *   - snake_case    → `my_button`    → `MyButton`
 *   - space-separated → `my button`  → `MyButton`
 *   - already Pascal → `MyButton`    → `MyButton`
 *   - already camel  → `myButton`    → `MyButton`
 *
 * Non-alphanumeric characters are treated as separators; leading digits
 * are stripped because they can't start a JS identifier.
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

// -----------------------------------------------------------------------------
// Test exports — not part of the public adapter contract.
// -----------------------------------------------------------------------------
// Exported purely so future unit tests (or the type-level drift guards in
// `@shared/preview/types.test-d.ts` style) can exercise the pure path-
// parsing logic without needing a full SelectedElement fixture. Kept named
// with a leading underscore to make the "internal" intent obvious at
// every call site.

export const _internal = {
  splitPath,
  stripVueExtension,
  toPascalCase,
  deriveComponentNameFromPath
}
