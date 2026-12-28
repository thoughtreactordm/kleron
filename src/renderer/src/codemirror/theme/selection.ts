/**
 * The editor-theme choice, kept free of CodeMirror. `useThemeSync` runs at boot, before CodeMirror
 * loads with the first editor, so this only records the theme; `registry.ts` builds the extension
 * from that record and receives later changes through the sink bound here.
 */

import type { DarkSurface, ResolvedTokens, ThemeMode } from '@shared/theme'
import type { ThemeVariant } from './roles'

export interface EditorThemeOptions {
  paletteId: string
  variant: ThemeVariant
  tokens: ResolvedTokens
}

/**
 * The syntax variant for a resolved mode and dark-surface choice. Light ignores
 * the surface, the same way the token resolver does.
 */
export function resolveVariant(mode: ThemeMode, darkSurface: DarkSurface): ThemeVariant {
  if (mode === 'light') return 'light'
  return darkSurface === 'default' ? 'dark' : darkSurface
}

/**
 * Reads the `dark` class, the contract every mode change goes through. Nuxt UI's light tokens sit
 * on `.light, :host, :root`, so an element without the class is light, hence the negation. Unlike
 * a pixel probe, it is immune to mid-transition sampling.
 */
export function isLightColorMode(): boolean {
  return !document.documentElement.classList.contains('dark')
}

let selected: EditorThemeOptions | null = null
let sink: ((options: EditorThemeOptions) => void) | null = null

export function selectEditorTheme(options: EditorThemeOptions): void {
  selected = options
  sink?.(options)
}

/** The last recorded editor theme, or null before the first theme sync. */
export function selectedEditorTheme(): EditorThemeOptions | null {
  return selected
}

/** Called once by `registry.ts` when CodeMirror loads. */
export function bindEditorThemeSink(fn: (options: EditorThemeOptions) => void): void {
  sink = fn
}
