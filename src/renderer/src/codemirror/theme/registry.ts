/**
 * Live-view registry for theme changes.
 *
 * Appearance settings change in one place (`useThemeSync`) but have to reach
 * every open editor at once — a tab, a diff pane, a wiki editor, a pop-out
 * window. CodeMirror has no global theme call the way Monaco's
 * `monaco.editor.setTheme` did, so views register their theme compartment here
 * and `setEditorTheme` dispatches a reconfigure to all of them.
 *
 * The current theme is also *stored*, so an editor created after a theme change
 * opens correctly themed instead of flashing the default first.
 */

import type { Compartment, Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { buildChromeTheme } from './chrome'
import { buildHighlightExtension } from './highlight'
import { DEFAULT_PALETTE_ID } from './roles'

interface RegisteredView {
  view: EditorView
  compartment: Compartment
}

const views = new Set<RegisteredView>()

let current: Extension | null = null

/**
 * The theme every new view starts with. Computed lazily — it reads the Tailwind
 * palette through a canvas, so it must not run at module-evaluation time.
 */
export function currentEditorTheme(): Extension {
  if (!current) {
    current = [
      buildChromeTheme({ neutral: 'stone', primary: 'amber', variant: 'dark' }),
      buildHighlightExtension(DEFAULT_PALETTE_ID, 'dark')
    ]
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

/** Store the theme and push it to every live view. */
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
