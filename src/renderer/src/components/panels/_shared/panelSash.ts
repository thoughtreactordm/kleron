/**
 * Shared class builder for in-panel resize sashes (Browser docked Insights,
 * Kanban card splits) styled in `main.css` (`.kleron-sash`) to mirror Kleron's
 * Dockview panel sashes in `PanelHost.vue` across flush and spaced modes.
 *
 * `orientation` matches `USplitter`:
 * - `'vertical'` stacks panes top/bottom (horizontal divider bar, `ns-resize`)
 * - `'horizontal'` stacks panes left/right (vertical divider bar, `ew-resize`)
 *
 * `mode`:
 * - `'seam'` (default): 1px layout footprint for pure-DOM `USplitter` handles
 *   where Reka's `hitAreaMargins` provides the wider pointer grab area.
 * - `'native-view'`: 4px transparent strip (matching Dockview `.dv-sash`) so an
 *   adjacent OS-level `WebContentsView` cannot steal pointer events or clip the
 *   4px hover bar.
 */
export type PanelSashOrientation = 'horizontal' | 'vertical'

export interface PanelSashOptions {
  mode?: 'seam' | 'native-view'
}

export function panelSashClass(
  orientation: PanelSashOrientation,
  options: PanelSashOptions = {}
): string {
  const mode = options.mode ?? 'seam'
  const isVerticalStack = orientation === 'vertical'
  const barClass = isVerticalStack ? 'kleron-sash--bar-x' : 'kleron-sash--bar-y'
  const cursorClass = isVerticalStack ? 'cursor-ns-resize' : 'cursor-ew-resize'
  const sizeClass = isVerticalStack
    ? mode === 'native-view'
      ? 'h-1 w-full'
      : 'h-px w-full'
    : mode === 'native-view'
      ? 'w-1 h-full'
      : 'w-px h-full'

  return [
    'kleron-sash',
    barClass,
    'relative z-10 shrink-0 select-none touch-none bg-transparent focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-primary',
    sizeClass,
    cursorClass
  ].join(' ')
}
