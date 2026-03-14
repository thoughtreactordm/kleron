/**
 * Monaco Editor loader configuration.
 *
 * Setup notes:
 * - Package: `@guolao/vue-monaco-editor` (Vue 3 port of @monaco-editor/react)
 *   NOTE: The orchestration plan referenced `@monaco-editor/vue` which does not exist
 *   on npm. `@guolao/vue-monaco-editor` is the correct Vue 3 equivalent — it uses
 *   `@monaco-editor/loader` internally and exposes `VueMonacoEditor` and
 *   `VueMonacoDiffEditor` components (not `MonacoEditor`/`MonacoDiffEditor`).
 * - `loader.config({ monaco })` points the AMD loader at local node_modules instead
 *   of the default CDN, satisfying Electron's offline/CSP requirements.
 * - This file must be imported in main.ts AFTER monaco-env.ts (which sets
 *   window.MonacoEnvironment before monaco-editor's pre-bundle captures globalThis).
 *
 * Worker setup (see monaco-env.ts):
 * - The pre-bundled monaco-editor.js captures `globalThis.MonacoEnvironment` at module
 *   parse time. monaco-env.ts must run first so Monaco finds our getWorker definition.
 * - Workers are provided via Vite's `?worker` imports, which produce blob: URLs in
 *   production and avoid CSP violations from Vite dev-server worker URLs.
 *
 * CSP changes (src/renderer/index.html):
 * - Added `worker-src blob:` — Monaco workers are created from blob: URLs.
 * - Added `connect-src 'self' blob:` as a belt-and-suspenders addition for worker comms.
 *
 * Fallback plan:
 * - If `@guolao/vue-monaco-editor` has issues with a future Electron renderer protocol
 *   change, the alternative is `vite-plugin-monaco-editor` with explicit worker config.
 */

import loader from '@monaco-editor/loader'
import * as monaco from 'monaco-editor'

// Use local node_modules — not CDN
loader.config({ monaco })

export function applyMonacoTheme(theme: 'vs' | 'vs-dark' | 'hc-black'): void {
  monaco.editor.setTheme(theme)
}
