/**
 * Class builder for in-panel sashes, styled by `.kleron-sash` in `main.css`. `seam` (default) is a
 * 1px footprint for USplitter handles that rely on Reka's hitAreaMargins. `native-view` is a 4px
 * transparent strip so an adjacent OS-level WebContentsView cannot steal pointer events or clip
 * the hover bar.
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
