import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { applyPolish, POLISH_GLASS_KEYS, POLISH_KEYS, type PolishFlags } from '../polish'

const POLISH_CSS = readFileSync(join(__dirname, '../polish.css'), 'utf8')
const MAIN_CSS = readFileSync(join(__dirname, '../../assets/main.css'), 'utf8')

function fakeRoot(): HTMLElement & { style: { setProperty: ReturnType<typeof vi.fn> } } {
  return {
    dataset: {},
    style: { setProperty: vi.fn() }
  } as unknown as HTMLElement & { style: { setProperty: ReturnType<typeof vi.fn> } }
}

describe('polish controller (applyPolish)', () => {
  it('exposes the expected settings keys', () => {
    expect(POLISH_KEYS).toEqual({
      depth: 'appearance.polish.depth',
      sheen: 'appearance.polish.sheen',
      glass: 'appearance.polish.glass'
    })
    expect(POLISH_GLASS_KEYS).toEqual({
      canvas: 'appearance.polish.glassCanvas',
      canvasOpacity: 'appearance.polish.glassCanvasOpacity'
    })
  })

  it('sets root data attributes for all 8 flag combinations with and without see-through window backing', () => {
    const bools = [false, true]
    for (const depth of bools) {
      for (const sheen of bools) {
        for (const glass of bools) {
          const flags: PolishFlags = { depth, sheen, glass }

          const withWindow = fakeRoot()
          applyPolish(flags, withWindow, { glassWindow: true })
          expect(withWindow.dataset.fxDepth).toBe(depth ? 'on' : 'off')
          expect(withWindow.dataset.fxSheen).toBe(sheen ? 'on' : 'off')
          expect(withWindow.dataset.fxGlass).toBe(glass ? 'on' : 'off')
          expect(withWindow.dataset.fxGlassWindow).toBe(glass ? 'on' : 'off')

          const withoutWindow = fakeRoot()
          applyPolish(flags, withoutWindow, { glassWindow: false })
          expect(withoutWindow.dataset.fxDepth).toBe(depth ? 'on' : 'off')
          expect(withoutWindow.dataset.fxSheen).toBe(sheen ? 'on' : 'off')
          expect(withoutWindow.dataset.fxGlass).toBe(glass ? 'on' : 'off')
          expect(withoutWindow.dataset.fxGlassWindow).toBe('off')
        }
      }
    }
  })

  it('honors glassCanvas=false and clamps glassCanvasOpacity into [0, 100]', () => {
    const root = fakeRoot()
    applyPolish(
      { depth: false, sheen: false, glass: true, glassCanvas: false, glassCanvasOpacity: 45 },
      root,
      { glassWindow: true }
    )
    expect(root.dataset.fxGlass).toBe('on')
    expect(root.dataset.fxGlassWindow).toBe('off')
    expect(root.style.setProperty).toHaveBeenCalledWith('--fx-canvas-opacity', '45%')

    applyPolish(
      { depth: false, sheen: false, glass: true, glassCanvas: true, glassCanvasOpacity: -10 },
      root,
      { glassWindow: true }
    )
    expect(root.dataset.fxGlassWindow).toBe('on')
    expect(root.style.setProperty).toHaveBeenLastCalledWith('--fx-canvas-opacity', '0%')

    applyPolish(
      { depth: false, sheen: false, glass: true, glassCanvas: true, glassCanvasOpacity: 150 },
      root,
      { glassWindow: true }
    )
    expect(root.style.setProperty).toHaveBeenLastCalledWith('--fx-canvas-opacity', '100%')
  })
})

describe('polish.css invariants', () => {
  it('respects prefers-reduced-motion, prefers-reduced-transparency, and forced-colors', () => {
    expect(POLISH_CSS).toContain('@media (prefers-reduced-motion: reduce)')
    expect(POLISH_CSS).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*transition:\s*none/)
    expect(POLISH_CSS).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*--fx-hover:\s*0/)
    expect(POLISH_CSS).toContain('@media (prefers-reduced-transparency: reduce)')
    expect(POLISH_CSS).toContain('@media (forced-colors: active)')
  })

  it('gates canvas transparency on data-fx-glass-window=on and uses --fx-canvas-opacity', () => {
    expect(POLISH_CSS).toContain("html[data-fx-glass='on'][data-fx-glass-window='on']")
    expect(POLISH_CSS).toContain('var(--fx-canvas-opacity, 70%)')
    expect(POLISH_CSS).not.toMatch(/html\[data-fx-glass='on'\]\s*\{\s*background-color:/)
  })

  it('protects OLED glass contrast and preserves chat-group tab tint gradients', () => {
    expect(POLISH_CSS).toContain(
      '--fx-glass-surface: color-mix(in oklab, var(--ui-bg) 45%, var(--ui-bg-elevated))'
    )
    expect(POLISH_CSS).toContain(':has([data-chat-group-tint])')
    expect(POLISH_CSS).not.toMatch(/\.dv-tab\.dv-active-tab[^{]*\{\s*background-image:/)
    expect(POLISH_CSS).toContain('.dockview-theme-kleron .dv-tabs-overflow-container')
    expect(POLISH_CSS).toContain("html[data-fx-glass='on']")
  })

  it('recesses the full switch track and bevels switch/slider knobs', () => {
    expect(POLISH_CSS).toMatch(
      /\.fx-switch-track\s*\{[\s\S]*border-width:\s*0;[\s\S]*padding:\s*2px;/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*:is\(\.fx-field,\s*\.fx-well:not\(\.fx-switch-track\),\s*\.chat-card-pre,\s*\.chat-markdown pre\)\s*\{\s*--fx-recess:/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\[data-fx-sheen='on'\]\s*:is\(\.fx-field,\s*\.fx-well:not\(\.fx-switch-track\),\s*\.chat-card-pre,\s*\.chat-markdown pre\)\s*\{\s*--fx-lip:/
    )
    expect(POLISH_CSS).toMatch(
      /\.dark\[data-fx-depth='on'\]\[data-fx-sheen='on'\]\s*:is\(\.fx-field,\s*\.fx-well:not\(\.fx-switch-track\),\s*\.chat-card-pre,\s*\.chat-markdown pre\)\s*\{\s*--fx-lip:/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*\.fx-switch-track\s*\{[\s\S]*?--fx-rim:\s*inset 0 -1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\.dark\[data-fx-depth='on'\]\s*\.fx-switch-track,[\s\S]*?--fx-lip:\s*0 1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\[data-fx-sheen='on'\]\s*\.fx-switch-track\s*\{[\s\S]*?--fx-rim:\s*inset 0 -1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\.dark\[data-fx-depth='on'\]\[data-fx-sheen='on'\]\s*\.fx-switch-track,[\s\S]*?--fx-lip:\s*0 1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*\.fx-knob\s*\{[\s\S]*--fx-rim:\s*inset 0 1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*\.fx-knob\s*\{[\s\S]*--fx-under:\s*inset 0 -1px 0/
    )
    expect(POLISH_CSS).toMatch(/\[data-fx-depth='on'\]\s*\.fx-knob\s*\{[\s\S]*linear-gradient\(/)
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\.fx-knob\s*\{[\s\S]*--fx-rim:\s*inset 0 1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\.fx-knob\s*\{[\s\S]*--fx-under:\s*inset 0 -1px 0/
    )
    expect(POLISH_CSS).toMatch(/\[data-fx-sheen='on'\]\s*\.fx-knob\s*\{[\s\S]*linear-gradient\(/)
    expect(POLISH_CSS).not.toContain('inset 0 1px 0.5px')
    expect(POLISH_CSS).not.toContain('inset 0 -1.5px 1.5px')
  })

  it('keeps overhead lighting unified across edge rails with curved rims and never flips on press', () => {
    expect(POLISH_CSS).not.toContain('--fx-tab-rim: 1px 0')
    expect(POLISH_CSS).not.toContain('--fx-tab-rim: -1px 0')
    expect(POLISH_CSS).not.toContain('--fx-dir: to top')
    expect(POLISH_CSS).not.toContain('background-size: 100% 1px')
    expect(POLISH_CSS).not.toContain('inset 0 2px 0')
    expect(POLISH_CSS).toMatch(
      /\.dv-groupview\.dv-active-group:not\(\.dv-edge-collapsed\):not\(\.dv-groupview-header-bottom\)[\s\S]*--fx-tab-rim-shadow:\s*inset 0 1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\.dv-groupview:is\(\.dv-groupview-header-left,\s*\.dv-groupview-header-right\):not\(\.dv-edge-collapsed\)[\s\S]*--fx-rim:\s*0 0 transparent;/
    )
    expect(POLISH_CSS).toMatch(
      /\.dv-groupview:is\(\.dv-groupview-header-left,\s*\.dv-groupview-header-right\):not\(\.dv-edge-collapsed\)[\s\S]*>\s*\.dv-vue-part\s*>\s*div::before\s*\{[\s\S]*border-radius:\s*var\(--kleron-tab-inner-corners\);[\s\S]*box-shadow:\s*var\(--fx-tab-rim-shadow\);[\s\S]*mask-image:\s*linear-gradient\([\s\S]*var\(--fx-tab-rim-fade\)[\s\S]*transparent var\(--kleron-flare-size\)/
    )
    const forcedColorsBlock = POLISH_CSS.match(
      /@media \(forced-colors: active\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(forcedColorsBlock).toContain(
      '.dockview-theme-kleron .dv-tab.dv-active-tab > .dv-vue-part > div::before'
    )
    expect(POLISH_CSS).not.toMatch(/\.dv-tab\.dv-active-tab[^{]*\{\s*background-image:/)
    expect(POLISH_CSS).toContain('dv-groupview-header-bottom')
  })

  it('applies overhead Sheen rim and wash to Dockview panels and veils the open top-strip tab mouth', () => {
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\][\s\S]*?\.dv-groupview:not\(\.dv-edge-collapsed\)\s*>\s*\.dv-content-container::before\s*\{[\s\S]*?z-index:\s*2;[\s\S]*?pointer-events:\s*none;[\s\S]*?box-shadow:[\s\S]*?background-image:\s*linear-gradient\([\s\S]*?transparent 58%/
    )
    expect(POLISH_CSS).toMatch(
      /html\[data-panel-spacing='spaced'\]\[data-fx-sheen='on'\][\s\S]*?\.dv-groupview:not\(\.dv-edge-collapsed\)\s*>\s*\.dv-content-container::before\s*\{\s*border-radius:\s*max\(0px,\s*calc\(var\(--kleron-panel-radius\)\s*-\s*1px\)\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /\.dark\[data-fx-sheen='on'\][\s\S]*?\.dv-groupview:not\(\.dv-edge-collapsed\)\s*>\s*\.dv-content-container::before\s*\{[\s\S]*?box-shadow:[\s\S]*?inset 0 1px 0 oklch\(from var\(--fx-light\) l c h \/ 0\.12\)[\s\S]*?background-image:\s*linear-gradient\([\s\S]*?transparent 50%/
    )
    expect(POLISH_CSS).toMatch(
      /\.dark\[data-fx-sheen='on'\][\s\S]*?\.dv-groupview\.dv-active-group:not\(\.dv-edge-collapsed\)\s*>\s*\.dv-content-container::before\s*\{[\s\S]*?inset 0 1px 0 oklch\(from var\(--fx-light\) l c h \/ 0\.16\)/
    )
    expect(POLISH_CSS).toMatch(
      /\.dv-groupview\.dv-groupview-header-bottom:not\(\.dv-edge-collapsed\)\s*>\s*\.dv-content-container::before\s*\{[\s\S]*?background-image:\s*none;/
    )
    expect(POLISH_CSS).toMatch(
      /\.dv-groupview:not\(\s*\.dv-edge-collapsed,\s*\.dv-groupview-header-left,\s*\.dv-groupview-header-right,\s*\.dv-groupview-header-bottom\s*\)[\s\S]*?bottom:\s*calc\(-1 \* var\(--kleron-hairline\)\);[\s\S]*?height:\s*var\(--kleron-hairline\);[\s\S]*?background-color:\s*var\(--fx-panel-bg\);[\s\S]*?mask-image:\s*linear-gradient\(/
    )
    const forcedColorsBlock = POLISH_CSS.match(
      /@media \(forced-colors: active\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(forcedColorsBlock).toContain(
      '.dockview-theme-kleron .dv-groupview > .dv-content-container::before'
    )
    expect(forcedColorsBlock).toMatch(
      /\.dockview-theme-kleron \.dv-tab\.dv-active-tab > \.dv-vue-part > div::before\s*\{\s*display:\s*none;\s*\}/
    )
  })

  it('keeps tab-joined swoops clean, clears flush-top sheet rims, and keeps open triggers seamless', () => {
    expect(POLISH_CSS).toContain("[data-fx-join-side='bottom']")
    expect(POLISH_CSS).toContain("[data-fx-join-side='right']")
    expect(POLISH_CSS).toContain("[data-fx-join-side='left']")
    expect(POLISH_CSS).toContain("[data-fx-join-side='top']")
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='bottom'\]\),\s*\.dark\[data-fx-sheen='on'\]\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='bottom'\]\)\s*\{\s*--fx-rim:\s*0 0 transparent;/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\][\s\S]*?\.fx-tab-trigger\.fx-tab-join-start:is\(\.fx-tab-side-right,\s*\.fx-tab-side-left\)[\s\S]*?--fx-rim:\s*inset 0 1px 0 oklch\(from var\(--fx-light\) l c h \/ 0\.55\);/
    )
    expect(POLISH_CSS).toMatch(
      /\.dark\[data-fx-sheen='on'\][\s\S]*?\.fx-tab-trigger\.fx-tab-join-start:is\(\.fx-tab-side-right,\s*\.fx-tab-side-left\)[\s\S]*?--fx-rim:\s*inset 0 1px 0 oklch\(from var\(--fx-light\) l c h \/ 0\.09\);/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\[data-fx-join-rim='top'\]\s*\{\s*box-shadow:\s*inset 0 1px 0 oklch\(from var\(--fx-light\) l c h \/ 0\.55\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /\.dark\[data-fx-sheen='on'\]\s*\[data-fx-join-rim='top'\]\s*\{\s*box-shadow:\s*inset 0 1px 0 oklch\(from var\(--fx-light\) l c h \/ 0\.09\);\s*\}/
    )
    expect(POLISH_CSS).not.toMatch(
      /\.fx-join\[data-fx-join-start='true'\]:is\(\[data-fx-join-side='right'\],\s*\[data-fx-join-side='left'\]\)/
    )
    expect(POLISH_CSS).toContain('.fx-card:not(.fx-tab-trigger),')
    expect(POLISH_CSS).toContain('.fx-raised.fx-c-neutral:not(.fx-solid, .fx-tab-trigger),')
    expect(POLISH_CSS).toContain(
      '.fx-raised:not(.fx-control, .fx-knob, .fx-solid, .fx-tab-trigger),'
    )
    expect(POLISH_CSS).toMatch(
      /\.fx-control\.fx-raised:hover:not\(:active,\s*:disabled,\s*\[aria-disabled='true'\],\s*\.fx-tab-trigger\)/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*\.fx-control\.fx-raised:not\(\.fx-tab-trigger\):active:not\(:disabled\)/
    )
    const forcedColorsBlock = POLISH_CSS.match(
      /@media \(forced-colors: active\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(forcedColorsBlock).toContain("[data-fx-join-rim='top']")
    expect(POLISH_CSS).not.toContain('.fx-join-bridge')
    expect(POLISH_CSS).not.toContain('.fx-join-lead-flare')
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*\.fx-tab-trigger\s*\{[\s\S]*--fx-drop:\s*0 0 transparent[\s\S]*--fx-under:\s*0 0 transparent/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\.fx-tab-trigger[\s\S]*--fx-under:\s*0 0 transparent[\s\S]*background-image:\s*none/
    )
    expect(MAIN_CSS).toMatch(
      /:is\(\.fx-overlay\.fx-sheet-end,\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='right'\]\)\)\s*\{\s*--tw-shadow:\s*var\(--shadow-sheet-end\);/
    )
    expect(MAIN_CSS).toMatch(
      /:is\(\.fx-overlay\.fx-sheet-start,\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='left'\]\)\)\s*\{\s*--tw-shadow:\s*var\(--shadow-sheet-start\);/
    )
    expect(MAIN_CSS).toMatch(
      /:is\(\.fx-overlay\.fx-sheet-top,\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='top'\]\)\)\s*\{\s*--tw-shadow:\s*var\(--shadow-sheet-top\);/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='bottom'\]\)\s*\{\s*--tw-shadow:\s*0 0 transparent;/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*:is\(\.fx-overlay\.fx-sheet-end,\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='right'\]\)\)\s*\{\s*--tw-shadow:\s*0 0 transparent;/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*:is\(\.fx-overlay\.fx-sheet-start,\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='left'\]\)\)\s*\{\s*--tw-shadow:\s*0 0 transparent;/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*:is\(\.fx-overlay\.fx-sheet-top,\s*\.fx-overlay:has\(\.fx-join\[data-fx-join-side='top'\]\)\)\s*\{\s*--tw-shadow:\s*0 0 transparent;/
    )
  })

  it('defines reactive accent hover edges and covers badges, keycaps, checkboxes, radios, and chat surfaces', () => {
    expect(POLISH_CSS).toContain('@property --fx-edge')
    expect(POLISH_CSS).toContain('var(--fx-edge)')
    expect(POLISH_CSS).toContain('color-mix(in oklab, var(--ui-primary)')
    expect(POLISH_CSS).toContain('color-mix(in oklab, var(--ui-secondary)')
    expect(POLISH_CSS).toMatch(/\[data-fx-depth='on'\]\s*\.fx-panel\s*\{/)
    expect(POLISH_CSS).toMatch(/\[data-fx-depth='on'\]\[data-fx-glass='on'\]\s*\.fx-panel\s*\{/)
    expect(POLISH_CSS).toContain('.fx-chip')
    expect(POLISH_CSS).toContain('.fx-kbd')
    expect(POLISH_CSS).toContain('.fx-check')
    expect(POLISH_CSS).toContain('.fx-radio')
    expect(POLISH_CSS).toContain('.chat-card')
    expect(POLISH_CSS).toContain('.chat-markdown pre')
    expect(POLISH_CSS).toContain('.fx-control.fx-face:hover:not(:disabled)')
  })

  it('draws dark-top lit-below inset grooves for flush splitters, headers, separators, and dividers without touching tab seams', () => {
    expect(POLISH_CSS).toContain('--fx-groove-dark:')
    expect(POLISH_CSS).toContain('--fx-groove-light:')
    expect(POLISH_CSS).toContain('box-shadow: 0 1px 0 var(--fx-groove-light);')
    expect(POLISH_CSS).toContain('box-shadow: 1px 0 0 var(--fx-groove-light-v);')
    expect(POLISH_CSS).toContain('box-shadow: inset 0 1px 0 var(--fx-groove-light);')
    expect(POLISH_CSS).toContain('.dv-sash:not(:hover, :active)::after')
    expect(POLISH_CSS).toMatch(
      /html:not\(\[data-panel-spacing='spaced'\]\)\[data-fx-depth='on'\]\s*\.dockview-theme-kleron\s*\.dv-split-view-container\s*\{\s*--dv-separator-border:\s*transparent;/
    )
    expect(POLISH_CSS).toContain('.kleron-sash--bar-x')
    expect(POLISH_CSS).toContain('.kleron-sash--bar-y')
    expect(POLISH_CSS).toContain('.fx-header:not(.border-b-0)')
    expect(POLISH_CSS).toContain('.fx-footer:not(.border-t-0)')
    expect(POLISH_CSS).toMatch(
      /html:not\(\[data-panel-spacing='spaced'\]\)\[data-fx-depth='on'\]\s*\.fx-footer:not\(\.border-t-0\)\s*\{[\s\S]*?box-shadow:\s*inset 0 1px 0 var\(--fx-groove-light\);/
    )
    const forcedColorsBlock = POLISH_CSS.match(
      /@media \(forced-colors: active\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(forcedColorsBlock).toContain('.fx-footer,')
    expect(POLISH_CSS).toContain('.fx-divider-h')
    expect(POLISH_CSS).toContain('.fx-divider-v')
    expect(POLISH_CSS).toContain('.fx-divide-y > :not(:first-child)')
    expect(POLISH_CSS).toContain('.chat-markdown hr')
    expect(POLISH_CSS).not.toContain('--kleron-strip-line')
  })

  it('unclips visible Dockview containers in spaced Depth mode so panel shadows are not sliced', () => {
    expect(POLISH_CSS).toMatch(
      /\[data-panel-spacing='spaced'\]\[data-fx-depth='on'\][\s\S]*\.dv-split-view-container,[\s\S]*\.dv-split-view-container \.dv-view-container \.dv-view\.visible,[\s\S]*\.dv-groupview:not\(\.dv-edge-collapsed\)[\s\S]*overflow:\s*visible\s*!important;/
    )
  })

  it('blurs modal, slideover, and drawer scrims under Glass with reduced-transparency and forced-colors guards', () => {
    expect(POLISH_CSS).toContain('--fx-scrim-surface: var(--ui-bg-elevated);')
    expect(POLISH_CSS).toContain('--fx-scrim-bg: 52%;')
    expect(POLISH_CSS).toContain('--fx-scrim-bg: 56%;')
    expect(POLISH_CSS).toContain('--fx-scrim-filter: blur(8px);')
    expect(POLISH_CSS).toMatch(
      /html\[data-fx-glass='on'\]\s*\.fx-scrim\s*\{\s*backdrop-filter:\s*var\(--fx-scrim-filter\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /html\[data-fx-glass='on'\]\s*\.fx-scrim:not\(\.fx-scrim-custom\)\s*\{\s*background-color:\s*color-mix\(in oklab,\s*var\(--fx-scrim-surface\)\s*var\(--fx-scrim-bg\),\s*transparent\);\s*\}/
    )

    const reducedTransparencyBlock = POLISH_CSS.match(
      /@media \(prefers-reduced-transparency: reduce\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(reducedTransparencyBlock).toBeDefined()
    expect(reducedTransparencyBlock).toMatch(
      /html\[data-fx-glass='on'\]\s*\.fx-scrim\s*\{\s*backdrop-filter:\s*none;\s*\}/
    )
    expect(reducedTransparencyBlock).toMatch(
      /html\[data-fx-glass='on'\]\s*\.fx-scrim:not\(\.fx-scrim-custom\)\s*\{\s*background-color:\s*color-mix\(in oklab,\s*var\(--fx-scrim-surface\)\s*75%,\s*transparent\);\s*\}/
    )

    const forcedColorsBlock = POLISH_CSS.match(
      /@media \(forced-colors: active\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(forcedColorsBlock).toBeDefined()
    expect(forcedColorsBlock).toMatch(
      /html\[data-fx-glass='on'\]\s*\.fx-scrim\s*\{\s*backdrop-filter:\s*none;\s*\}/
    )
  })

  it('balances light-mode recess shadows via --fx-rk and gives light controls and cards tonal Sheen separation', () => {
    const rootBlock = POLISH_CSS.match(/:root\s*\{[\s\S]*?\n\}/)?.[0]
    expect(rootBlock).toContain('--fx-shade-l: 0.36;')
    expect(rootBlock).toContain('--fx-sk: 0.9;')
    expect(rootBlock).toContain('--fx-rk: 0.42;')
    expect(rootBlock).toContain('--fx-key:')
    expect(rootBlock).toContain('--fx-panel-bg:')

    const darkBlock = POLISH_CSS.match(/\.dark\s*\{[\s\S]*?\n\}/)?.[0]
    expect(darkBlock).toContain('--fx-rk: 1.15;')
    expect(darkBlock).toContain('--fx-panel-bg: var(--ui-bg);')

    expect(POLISH_CSS).toMatch(
      /html:not\(\.dark\):is\(\[data-fx-depth='on'\],\s*\[data-fx-sheen='on'\]\)\s*\.dockview-theme-kleron[\s\S]*?--dv-activegroup-visiblepanel-tab-background-color:\s*var\(--fx-panel-bg\);[\s\S]*?--dv-inactivegroup-visiblepanel-tab-background-color:\s*var\(--fx-panel-bg\);[\s\S]*?--kleron-tab-chrome:/
    )
    expect(POLISH_CSS).toMatch(
      /html:not\(\.dark\):is\(\[data-fx-depth='on'\],\s*\[data-fx-sheen='on'\]\)[\s\S]*?\.dv-content-container,[\s\S]*?\.fx-panel\s*\{\s*background-color:\s*var\(--fx-panel-bg\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /html:not\(\.dark\):is\(\[data-fx-depth='on'\],\s*\[data-fx-sheen='on'\]\)[\s\S]*?\.dv-vue-part::before,[\s\S]*?\.dv-vue-part::after\s*\{\s*background-color:\s*var\(--fx-panel-bg\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /:is\(\[data-fx-depth='on'\],\s*\[data-fx-sheen='on'\]\)\s*\.fx-control\.fx-raised\.fx-c-neutral:not\(\.fx-solid,\s*\.fx-tab-trigger\)\s*\{\s*--fx-edge:/
    )
    expect(POLISH_CSS).toMatch(
      /:is\(\[data-fx-depth='on'\],\s*\[data-fx-sheen='on'\]\)\s*:is\(\.fx-card:not\(\.fx-tab-trigger,\s*\.fx-solid\),\s*\.chat-card,\s*\.fx-overlay:not\(:has\(\.fx-join\)\)\)\s*\{\s*--fx-edge:/
    )
    expect(POLISH_CSS).toMatch(
      /:is\(\[data-fx-depth='on'\],\s*\[data-fx-sheen='on'\]\)\s*:is\(\.fx-field,\s*\.fx-well:not\(\.fx-switch-track\),\s*\.chat-card-pre,\s*\.chat-markdown pre\)\s*\{\s*--fx-edge:\s*inset 0 1px 0/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*:is\(\.fx-field,\s*\.fx-well:not\(\.fx-switch-track\),\s*\.chat-card-pre,\s*\.chat-markdown pre\)\s*\{[\s\S]*?var\(--fx-rk\)/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-depth='on'\]\s*\.fx-switch-track\s*\{[\s\S]*?var\(--fx-rk\)/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\.fx-control\.fx-raised\.fx-c-neutral:not\(\.fx-solid,\s*\.fx-tab-trigger\)\s*\{[\s\S]*?--fx-under:[\s\S]*?background-image:\s*linear-gradient\([\s\S]*?var\(--fx-key\)/
    )
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*:is\(\.fx-card:not\(\.fx-tab-trigger,\s*\.fx-solid\),\s*\.chat-card,\s*\.fx-overlay:not\(:has\(\.fx-join\)\)\)\s*\{[\s\S]*?--fx-under:[\s\S]*?background-image:\s*linear-gradient\([\s\S]*?var\(--fx-key\)/
    )
    expect(POLISH_CSS).toContain(
      '.fx-raised:not(.fx-control, .fx-knob, .fx-solid, .fx-tab-trigger)'
    )
    expect(POLISH_CSS).not.toMatch(/\.fx-raised:not\(\.fx-control\)\s*,/)
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\.fx-chip\.fx-c-neutral:not\(\.fx-solid\)\s*\{[\s\S]*?--fx-under:[\s\S]*?background-image:\s*linear-gradient\([\s\S]*?var\(--fx-key\)/
    )
    expect(POLISH_CSS).not.toMatch(/\.fx-tab-pill[\s\S]{0,200}var\(--fx-key\)/)
    const fxFaceBlock = POLISH_CSS.match(/\[data-fx-sheen='on'\]\s*\.fx-face\s*\{[^}]*\}/)?.[0]
    expect(fxFaceBlock).toBeDefined()
    expect(fxFaceBlock).not.toContain('transition-property')
    expect(POLISH_CSS).toMatch(
      /\[data-fx-sheen='on'\]\s*\.fx-control\.fx-face\s*\{[\s\S]*?transition-property:/
    )
  })

  it('uses translucent dark ink borders and restrained grooves on light glass-window chrome and restores opaque values under reduced transparency', () => {
    expect(POLISH_CSS).toMatch(
      /html:not\(\.dark\)\[data-fx-glass='on'\]\[data-fx-glass-window='on'\]\s*\{[\s\S]*?--fx-glass-divider:\s*oklch\(from var\(--ui-border-inverted\) l c h \/ 0\.14\);[\s\S]*?--fx-groove-dark:\s*oklch\(from var\(--ui-border-inverted\) l c h \/ 0\.17\);[\s\S]*?--fx-groove-light:\s*oklch\(from var\(--fx-light\) l c h \/ 0\.12\);[\s\S]*?--fx-groove-light-v:\s*oklch\(from var\(--fx-light\) l c h \/ 0\.08\);/
    )
    expect(POLISH_CSS).toMatch(
      /html:not\(\s*\.dark\s*\)\[data-fx-depth='on'\]\[data-fx-sheen='on'\]\[data-fx-glass='on'\]\[data-fx-glass-window='on'\]\s*\{[\s\S]*?--fx-groove-light:\s*oklch\(from var\(--fx-light\) l c h \/ 0\.18\);[\s\S]*?--fx-groove-light-v:\s*oklch\(from var\(--fx-light\) l c h \/ 0\.12\);/
    )
    expect(POLISH_CSS).toMatch(
      /html:not\(\.dark\):not\(\[data-panel-spacing='spaced'\]\):not\(\s*\[data-fx-depth='on'\]\s*\)\[data-fx-glass='on'\]\[data-fx-glass-window='on'\]\s*\.dockview-theme-kleron\s*\.dv-split-view-container\s*\{\s*--dv-separator-border:\s*transparent;/
    )
    expect(POLISH_CSS).toMatch(
      /\.dv-sash:not\(:hover,\s*:active\)::after\s*\{\s*background-color:\s*var\(--fx-glass-divider\);/
    )
    expect(POLISH_CSS).toMatch(
      /\.fx-header:not\(\.border-b-0\)\s*\{\s*border-bottom-color:\s*var\(--fx-glass-divider\);/
    )
    expect(POLISH_CSS).toMatch(
      /\.fx-footer:not\(\.border-t-0\)\s*\{\s*border-top-color:\s*var\(--fx-glass-divider\);/
    )
    expect(POLISH_CSS).toMatch(
      /:is\(\.bg-canvas,\s*nav\[aria-label='Spaces'\]\)\s*\.fx-divider-h\s*\{\s*border-top-color:\s*var\(--fx-glass-divider\);/
    )
    expect(POLISH_CSS).toMatch(
      /:is\(\.ring-default,\s*\.hover\\:ring-default:hover\):not\(\.fx-tab-trigger\)\s*\{\s*--tw-ring-color:\s*var\(--fx-glass-divider\);/
    )

    const reducedTransparencyBlock = POLISH_CSS.match(
      /@media \(prefers-reduced-transparency: reduce\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(reducedTransparencyBlock).toBeDefined()
    expect(reducedTransparencyBlock).toContain('--fx-glass-divider: var(--ui-border);')
    expect(reducedTransparencyBlock).toContain('--fx-groove-dark: color-mix(')
    expect(reducedTransparencyBlock).toContain(
      '--fx-groove-light: oklch(from var(--fx-light) l c h / 0.55);'
    )
    expect(reducedTransparencyBlock).toContain(
      '--fx-groove-light-v: oklch(from var(--fx-light) l c h / 0.35);'
    )
    expect(reducedTransparencyBlock).toContain(
      '--fx-groove-light: oklch(from var(--fx-light) l c h / 0.95);'
    )
    expect(reducedTransparencyBlock).toContain(
      '--fx-groove-light-v: oklch(from var(--fx-light) l c h / 0.72);'
    )
  })

  it('does not infer card hover interactivity from nested radios or checkboxes inside static UCard containers', () => {
    // Segmented SettingControls use role="radio" inside static Settings UCards;
    // only explicitly interactive cards (e.g. variant="card" via fx-interactive) should take card hover styling.
    expect(POLISH_CSS).not.toContain(".fx-card:has([role='radio'], [role='checkbox'])")
    expect(POLISH_CSS).toContain('.fx-card.fx-interactive')
  })

  it('defines frosted .hub-reading-scrim and .hub-strip-scrim rules with glass, reduced-transparency, and forced-colors guards', () => {
    expect(POLISH_CSS).toMatch(
      /\.hub-reading-scrim\s*\{\s*background-color:\s*color-mix\(in oklab,\s*var\(--ui-bg\) 76%,\s*transparent\);\s*backdrop-filter:\s*blur\(8px\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /html\[data-fx-glass='on'\]\s*\.hub-reading-scrim\s*\{\s*background-color:\s*color-mix\(in oklab,\s*var\(--ui-bg\) 80%,\s*transparent\);\s*backdrop-filter:\s*blur\(14px\) saturate\(1\.3\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /html\[data-fx-glass='on'\]\[data-fx-glass-window='on'\]\s*\.hub-reading-scrim\s*\{\s*background-color:\s*color-mix\(in oklab,\s*var\(--ui-bg\) 84%,\s*transparent\);\s*backdrop-filter:\s*blur\(16px\) saturate\(1\.35\);\s*\}/
    )
    expect(POLISH_CSS).toMatch(
      /html\[data-fx-glass='on'\]\[data-fx-glass-window='on'\]\s*\.hub-strip-scrim\s*\{\s*background-color:\s*color-mix\(in oklab,\s*var\(--ui-bg\) 72%,\s*transparent\);\s*backdrop-filter:\s*blur\(12px\) saturate\(1\.25\);\s*\}/
    )

    const reducedTransparencyBlock = POLISH_CSS.match(
      /@media \(prefers-reduced-transparency: reduce\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(reducedTransparencyBlock).toContain('.hub-reading-scrim')
    expect(reducedTransparencyBlock).toContain('.hub-strip-scrim')
    expect(reducedTransparencyBlock).toContain('background-color: var(--ui-bg);')

    const forcedColorsBlock = POLISH_CSS.match(
      /@media \(forced-colors: active\)\s*\{[\s\S]*?\n\}/
    )?.[0]
    expect(forcedColorsBlock).toContain('.hub-reading-scrim')
    expect(forcedColorsBlock).toContain('.hub-strip-scrim')
  })
})
