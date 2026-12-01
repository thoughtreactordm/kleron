/**
 * The editor-theme choice, kept free of CodeMirror.
 *
 * `useThemeSync` runs at boot, but CodeMirror loads with the first editor
 * (spec-codebase-hardening D6). So the sync only *records* what the editor
 * theme should be; `registry.ts`, which loads with CodeMirror, builds the
 * extension from that record and receives every later change through the sink
 * it binds here.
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
 * Is the app currently rendering in light mode?
 *
 * Reads the `dark` class, because that class *is* the contract: Nuxt UI
 * declares `@variant dark (&:where(.dark, .dark *))` and defines its light
 * token set on `.light, :host, :root`, so an element with no class is light by
 * Nuxt UI's own reckoning — hence the negation rather than a check for
 * `.light`. Everything that can change the mode (`appearance.colorMode`,
 * VueUse's `useColorMode`, the header dropdown) expresses itself through it.
 *
 * This used to sample the computed background of `#app`, which never once
 * reported light: nothing sets a background on that element, so the probe read
 * `rgba(0, 0, 0, 0)`, hit the zero-alpha guard and returned false every time.
 * Reading the class is also immune to being sampled mid-transition, which a
 * pixel probe is not.
 */
export function isLightColorMode(): boolean {
  return !document.documentElement.classList.contains('dark')
}

let selected: EditorThemeOptions | null = null
let sink: ((options: EditorThemeOptions) => void) | null = null

/** Record the editor theme, and push it to live views once CodeMirror is loaded. */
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
