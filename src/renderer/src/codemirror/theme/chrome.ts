/**
 * Editor chrome (background, gutter, selection, cursor, panels, tooltips) derived from the
 * resolved theme tokens, so a theme or dark-surface choice repaints the editor with the rest of
 * the UI. Roles with a semantic token use it; tints read steps of the theme's own ramps.
 */

import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { themeHex, type ResolvedTokens } from '@shared/theme'
import type { ThemeVariant } from './roles'

export interface ChromeOptions {
  tokens: ResolvedTokens
  variant: ThemeVariant
}

interface ChromeColors {
  bg: string
  fg: string
  border: string
  subtle: string
  muted: string
  accent: string
  selection: string
  inactiveSelection: string
  lineHighlight: string
  matchingBracket: string
  searchMatch: string
  searchMatchSelected: string
  gutterFg: string
  gutterActiveFg: string
}

function buildChromeColors({ tokens, variant }: ChromeOptions): ChromeColors {
  const hex = themeHex(tokens)
  const shared = {
    bg: hex.token('surface.base'),
    fg: hex.token('text.base'),
    border: hex.token('border.accented'),
    subtle: hex.token('surface.elevated'),
    muted: hex.token('text.muted'),
    accent: hex.token('accent.primary'),
    gutterFg: hex.token('text.dimmed'),
    gutterActiveFg: hex.token('text.highlighted')
  }

  if (variant === 'light') {
    return {
      ...shared,
      selection: hex.stepAlpha('primary', 300, 0.45),
      inactiveSelection: hex.stepAlpha('primary', 300, 0.25),
      lineHighlight: hex.stepAlpha('neutral', 300, 0.3),
      matchingBracket: hex.stepAlpha('primary', 400, 0.4),
      searchMatch: hex.stepAlpha('primary', 400, 0.45),
      searchMatchSelected: hex.stepAlpha('primary', 500, 0.6)
    }
  }

  return {
    ...shared,
    selection: hex.stepAlpha('primary', 800, 0.5),
    inactiveSelection: hex.stepAlpha('primary', 800, 0.3),
    lineHighlight: hex.stepAlpha('neutral', 800, 0.3),
    matchingBracket: hex.stepAlpha('primary', 700, 0.3),
    searchMatch: hex.stepAlpha('primary', 700, 0.4),
    searchMatchSelected: hex.stepAlpha('primary', 600, 0.55)
  }
}

/** Guide colours by nesting level, cycling — gold, violet, blue, green in the default themes. */
const INDENT_GUIDE_ROLES = ['warning', 'secondary', 'info', 'success'] as const

/**
 * Repeating colour bands, each `--indent-unit-width` wide (set on the editor by
 * `displayExtensions`). Band 0 holds the last colour because the first indent
 * is hidden, so the first visible guide takes the first colour.
 */
function indentLevelBands(colors: string[]): string {
  const band = (i: number): string => `calc(var(--indent-unit-width) * ${i})`
  const stops = colors.map((_, i) => {
    const color = colors[(i + colors.length - 1) % colors.length]
    return `${color} ${band(i)} ${band(i + 1)}`
  })
  return `repeating-linear-gradient(to right, ${stops.join(', ')})`
}

export function buildChromeTheme(options: ChromeOptions): Extension {
  const c = buildChromeColors(options)
  const isDark = options.variant !== 'light'
  const hex = themeHex(options.tokens)
  // Status colours from the theme's own ramps, so "added" and "error" read as
  // one colour across the editor, the git panel and the chat diff cards.
  const status = (
    role: 'success' | 'error' | 'warning' | 'info',
    dark: number,
    light: number
  ): string => hex.step(role, isDark ? dark : light)
  const statusAlpha = (
    role: 'success' | 'error',
    dark: number,
    light: number,
    alpha: number
  ): string => hex.stepAlpha(role, isDark ? dark : light, alpha)

  return EditorView.theme(
    {
      '&': {
        color: c.fg,
        backgroundColor: c.bg
      },
      '.cm-content': {
        caretColor: c.accent
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: c.accent,
        borderLeftWidth: '2px'
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: c.selection
      },
      '&:not(.cm-focused) .cm-selectionBackground': {
        backgroundColor: c.inactiveSelection
      },
      '.cm-activeLine': {
        backgroundColor: c.lineHighlight
      },

      '.cm-gutters': {
        backgroundColor: c.bg,
        color: c.gutterFg,
        borderRight: `1px solid ${c.border}`
      },
      '.cm-activeLineGutter': {
        backgroundColor: c.lineHighlight,
        color: c.gutterActiveFg
      },
      '.cm-foldPlaceholder': {
        backgroundColor: c.subtle,
        border: `1px solid ${c.border}`,
        color: c.muted
      },

      '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
        backgroundColor: c.matchingBracket,
        outline: `1px solid ${c.accent}`
      },
      '.cm-nonmatchingBracket': {
        outline: `1px solid ${status('error', 400, 600)}`
      },
      '.cm-searchMatch': {
        backgroundColor: c.searchMatch
      },
      '.cm-searchMatch.cm-searchMatch-selected': {
        backgroundColor: c.searchMatchSelected
      },
      '.cm-selectionMatch': {
        backgroundColor: c.inactiveSelection
      },

      '.cm-panels': {
        backgroundColor: c.subtle,
        color: c.fg,
        borderColor: c.border
      },
      '.cm-panels.cm-panels-top': { borderBottom: `1px solid ${c.border}` },
      '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${c.border}` },
      '.cm-panel input, .cm-panel button': {
        backgroundColor: c.bg,
        color: c.fg,
        border: `1px solid ${c.border}`,
        borderRadius: 'var(--ui-radius, 0.25rem)'
      },

      '.cm-tooltip': {
        backgroundColor: c.subtle,
        border: `1px solid ${c.border}`,
        borderRadius: 'var(--ui-radius, 0.25rem)',
        color: c.fg
      },
      '.cm-tooltip-autocomplete > ul > li': {
        color: c.fg
      },
      '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
        backgroundColor: c.selection,
        color: c.fg
      },
      '.cm-completionIcon': { color: c.muted },
      '.cm-completionDetail': { color: c.muted },
      '.cm-completionMatchedText': {
        color: c.accent,
        textDecoration: 'none'
      },

      // Set only the colour variables, not the `::before` background: that holds the package's
      // per-line marker gradient, and overriding it would discard the layout. The variables sit on
      // the marked line to beat the package's `&light`/`&dark` base-theme values.
      '& .cm-indent-markers': {
        '--indent-marker-bg-color': hex.stepAlpha('neutral', isDark ? 700 : 300, 0.6),
        '--indent-marker-active-bg-color': hex.stepAlpha('neutral', isDark ? 500 : 400, 0.9)
      },

      // Colourised guides (`editor.guides.indentationColors`): the plugin's gradients become a
      // mask over repeating colour bands, one per indent level, keeping its depth and active-block
      // logic. Only the mask's alpha matters, so inactive guides stay faint and the active block's
      // guide shows at full colour.
      '&.cm-indent-colors .cm-indent-markers': {
        '--indent-marker-bg-color': 'rgb(0 0 0 / 0.45)', // raw-colour-ok: mask alpha only
        '--indent-marker-active-bg-color': 'rgb(0 0 0)' // raw-colour-ok: mask alpha only
      },
      '&.cm-indent-colors .cm-indent-markers::before': {
        background: indentLevelBands(
          INDENT_GUIDE_ROLES.map((role) => hex.step(role, isDark ? 400 : 600))
        ),
        mask: 'var(--indent-markers)'
      },

      // The package's base theme hardcodes its own reds and greens, so these use the git panel's
      // and chat diff cards' colours. Line fills stay low-alpha because a chunk can be hundreds of
      // lines tall; the saturated colour goes on changed characters and the gutter stripe.
      '&.cm-merge-a .cm-changedLine': {
        backgroundColor: statusAlpha('error', 500, 400, isDark ? 0.11 : 0.13)
      },
      '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': {
        backgroundColor: statusAlpha('success', 500, 400, isDark ? 0.11 : 0.13)
      },
      '&.cm-merge-a .cm-changedText': {
        background: statusAlpha('error', 400, 500, 0.3)
      },
      '&.cm-merge-b .cm-changedText': {
        background: statusAlpha('success', 400, 500, 0.3)
      },
      /*
       * The deleted-chunk container gets no fill (the package renders one for every chunk, even
       * pure insertions); the red goes on the deleted lines. `position: relative` and the height
       * floor stop an empty chunk collapsing, which would send its absolute buttons to the
       * editor's edge.
       */
      '.cm-deletedChunk': {
        position: 'relative',
        minHeight: '1.9em'
      },
      '.cm-deletedLine': {
        background: statusAlpha('error', 400, 500, 0.18)
      },
      // Changed characters inside a deleted line — the part worth reading.
      '.cm-deletedChunk .cm-deletedText': {
        background: statusAlpha('error', 400, 500, 0.32)
      },
      '.cm-insertedLine': {
        background: statusAlpha('success', 400, 500, 0.18)
      },
      '.cm-changeGutter': { width: '3px', paddingLeft: '1px' },
      '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': {
        background: status('error', 400, 500)
      },
      '&.cm-merge-b .cm-changedLineGutter': {
        background: status('success', 400, 500)
      },
      '.cm-inlineChangedLineGutter': { background: c.accent },
      // The chunk controls are `UButton`s from `DiffTab` (see `renderMergeControl`), deliberately
      // not `<button>` elements, so the package's `.cm-deletedChunk button` rule cannot outrank
      // their utility classes. This rule styles only the row holding them.
      '.cm-chunkButtons': {
        display: 'flex',
        gap: '4px',
        alignItems: 'center'
      },
      '.cm-collapsedLines': {
        color: c.muted,
        background: c.subtle,
        borderTop: `1px solid ${c.border}`,
        borderBottom: `1px solid ${c.border}`
      },
      '.cm-collapsedLines:hover': { color: c.accent },

      // The package draws squiggles as a repeating background image in fixed reds and yellows,
      // which paints over the line highlight. Switching it off and using a wavy underline in the
      // app's severity colours is cheaper and correct in every variant.
      '.cm-lintRange': { backgroundImage: 'none' },
      '.cm-lintRange-error': {
        textDecoration: `underline wavy ${status('error', 400, 500)}`,
        textDecorationSkipInk: 'none'
      },
      '.cm-lintRange-warning': {
        textDecoration: `underline wavy ${status('warning', 400, 500)}`,
        textDecorationSkipInk: 'none'
      },
      '.cm-lintRange-info': {
        textDecoration: `underline wavy ${status('info', 400, 500)}`,
        textDecorationSkipInk: 'none'
      },
      '.cm-lintRange-hint': {
        textDecoration: `underline dotted ${c.muted}`,
        textDecorationSkipInk: 'none'
      },
      '.cm-tooltip-lint': { maxWidth: '32rem' },
      '.cm-diagnostic': {
        padding: '4px 8px',
        borderLeftWidth: '3px',
        borderLeftStyle: 'solid',
        whiteSpace: 'pre-wrap'
      },
      '.cm-diagnostic-error': { borderLeftColor: status('error', 400, 500) },
      '.cm-diagnostic-warning': { borderLeftColor: status('warning', 400, 500) },
      '.cm-diagnostic-info': { borderLeftColor: status('info', 400, 500) },
      '.cm-diagnostic-hint': { borderLeftColor: c.border },
      '.cm-diagnosticSource': { color: c.muted, fontSize: '90%' },
      '.cm-lint-marker-error': { color: status('error', 400, 500) },
      '.cm-lint-marker-warning': { color: status('warning', 400, 500) },
      '.cm-lint-marker-info': { color: status('info', 400, 500) },

      // Scrollbars — match the app's own chrome rather than the platform default.
      '.cm-scroller::-webkit-scrollbar': { width: '10px', height: '10px' },
      '.cm-scroller::-webkit-scrollbar-track': { background: 'transparent' },
      '.cm-scroller::-webkit-scrollbar-thumb': {
        background: hex.stepAlpha('neutral', isDark ? 600 : 400, 0.35),
        borderRadius: '5px'
      },
      '.cm-scroller::-webkit-scrollbar-thumb:hover': {
        background: hex.stepAlpha('neutral', 500, 0.55)
      }
    },
    { dark: isDark }
  )
}
