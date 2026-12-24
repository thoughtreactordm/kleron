/**
 * Views register their theme compartment here, and `setEditorTheme` reconfigures them all, because
 * CodeMirror has no global `setTheme`. The current theme is stored so an editor created after a
 * theme change opens correctly themed instead of flashing the default.
 */

import type { Compartment, Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { DEFAULT_THEME_ID, selectTheme } from '@shared/theme'
import { buildChromeTheme } from './chrome'
import { buildHighlightExtension } from './highlight'
import { DEFAULT_PALETTE_ID } from './roles'
import { bindEditorThemeSink, selectedEditorTheme, type EditorThemeOptions } from './selection'

interface RegisteredView {
  view: EditorView
  compartment: Compartment
}

const views = new Set<RegisteredView>()

let current: Extension | null = null

export function buildEditorTheme(options: EditorThemeOptions): Extension {
  return [
    buildChromeTheme({ tokens: options.tokens, variant: options.variant }),
    buildHighlightExtension(options.paletteId, options.variant)
  ]
}

/**
 * The theme every new view starts with: the one `useThemeSync` recorded
 * (usually before CodeMirror loaded), else the default dark theme. Computed
 * lazily so importing the registry resolves no theme.
 */
export function currentEditorTheme(): Extension {
  if (!current) {
    current = buildEditorTheme(
      selectedEditorTheme() ?? {
        paletteId: DEFAULT_PALETTE_ID,
        variant: 'dark',
        tokens: selectTheme({ themeId: DEFAULT_THEME_ID, mode: 'dark' }).resolved.tokens
      }
    )
  }
  return current
}

export function registerEditorView(view: EditorView, compartment: Compartment): void {
  views.add({ view, compartment })
}

export function unregisterEditorView(view: EditorView): void {
  for (const entry of views) {
    if (entry.view === view) {
      views.delete(entry)
      return
    }
  }
}

export function setEditorTheme(extension: Extension): void {
  current = extension
  for (const { view, compartment } of views) {
    view.dispatch({ effects: compartment.reconfigure(extension) })
  }
}

/** Number of live registered views. Test/diagnostic aid. */
export function registeredViewCount(): number {
  return views.size
}

// Later theme changes arrive from `useThemeSync` through the selection seam.
bindEditorThemeSink((options) => setEditorTheme(buildEditorTheme(options)))
