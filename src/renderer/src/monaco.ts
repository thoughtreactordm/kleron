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
import themeList from '../../../node_modules/monaco-themes/themes/themelist.json'

// Use local node_modules — not CDN
loader.config({ monaco })

// ── CSS var resolution helpers ─────────────────────────────────────────────

function resolveVarRgb(cssVar: string): string | null {
  try {
    const el = document.createElement('div')
    el.style.cssText = `display:none;color:var(${cssVar})`
    document.body.appendChild(el)
    const rgb = getComputedStyle(el).color
    document.body.removeChild(el)
    return rgb
  } catch {
    return null
  }
}

function rgbToHex6(rgb: string): string | null {
  const m = rgb.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/)
  if (!m) return null
  return `#${parseInt(m[1]).toString(16).padStart(2, '0')}${parseInt(m[2]).toString(16).padStart(2, '0')}${parseInt(m[3]).toString(16).padStart(2, '0')}`
}

function varHex(cssVar: string): string | null {
  const rgb = resolveVarRgb(cssVar)
  return rgb ? rgbToHex6(rgb) : null
}

function varHexAlpha(cssVar: string, alpha: number): string | null {
  const hex6 = varHex(cssVar)
  if (!hex6) return null
  return `${hex6}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`
}

// Lazy-load community theme JSON files (relative to this file → project root node_modules)
const themeModules = import.meta.glob<{ default: monaco.editor.IStandaloneThemeData }>(
  '../../../node_modules/monaco-themes/themes/*.json'
)

const definedThemes = new Set<string>(['vs', 'vs-dark', 'hc-black'])

export async function applyMonacoTheme(themeId: string): Promise<void> {
  if (!definedThemes.has(themeId)) {
    const displayName = (themeList as Record<string, string>)[themeId]
    if (displayName) {
      const key = `../../../node_modules/monaco-themes/themes/${displayName}.json`
      const mod = await themeModules[key]?.()
      if (mod) {
        monaco.editor.defineTheme(themeId, mod.default)
        definedThemes.add(themeId)
      }
    }
  }
  monaco.editor.setTheme(themeId)
}

// Built-in themes first, then all community themes alphabetically
export const MONACO_THEMES: { label: string; value: string }[] = [
  { label: 'Dark', value: 'vs-dark' },
  { label: 'Light', value: 'vs' },
  { label: 'High Contrast', value: 'hc-black' },
  ...(Object.entries(themeList as Record<string, string>)
    .sort(([, a], [, b]) => a.localeCompare(b))
    .map(([value, label]) => ({ label, value })))
]

// ── Match UI theme ──────────────────────────────────────────────────────────

/**
 * Generate a Monaco theme derived from the current Nuxt UI CSS variable values
 * and apply it. Base is `vs-dark` with `inherit: true` so syntax token rules
 * fall through — only editor chrome colors are overridden.
 *
 * Must be called after CSS variables have been applied (e.g. after nextTick
 * following an appConfig color change).
 */
export function applyMatchUITheme(): void {
  const colors: Record<string, string> = {}

  const bg = varHex('--ui-color-neutral-900')
  const fg = varHex('--ui-color-neutral-100')
  const cursor = varHex('--ui-color-primary-400')
  const lineNum = varHex('--ui-color-neutral-500')
  const widgetBg = varHex('--ui-color-neutral-800')
  const selection = varHexAlpha('--ui-color-primary-800', 0.5)
  const lineHL = varHexAlpha('--ui-color-neutral-800', 0.3)

  if (bg) colors['editor.background'] = bg
  if (fg) colors['editor.foreground'] = fg
  if (cursor) colors['editorCursor.foreground'] = cursor
  if (lineNum) {
    colors['editorLineNumber.foreground'] = lineNum
    colors['editorLineNumber.activeForeground'] = fg ?? lineNum
  }
  if (widgetBg) {
    colors['editorWidget.background'] = widgetBg
    colors['editorSuggestWidget.background'] = widgetBg
  }
  if (selection) colors['editor.selectionBackground'] = selection
  if (lineHL) colors['editor.lineHighlightBackground'] = lineHL

  monaco.editor.defineTheme('match-ui', {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors
  })
  definedThemes.add('match-ui')
  monaco.editor.setTheme('match-ui')
}
