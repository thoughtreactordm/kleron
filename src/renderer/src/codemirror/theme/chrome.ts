/**
 * Editor chrome derived from the resolved theme tokens.
 *
 * This is the "stop looking like VS Code" half of the theme engine: background,
 * gutter, selection, cursor, panels and tooltips all come from the same tokens
 * the rest of the UI renders against, so the editor reads as part of Kleron
 * rather than an embedded foreign app — and a theme, a dark-surface choice or a
 * `surface.base` override repaints it along with everything else.
 *
 * Where a role has a semantic token (`surface.base`, `text.base`,
 * `border.accented`) it uses it; the tints — selection, matches, the active
 * line — read steps of the theme's own ramps, since no single token means
 * "primary at 30% over the editor".
 */

import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { themeHex, type DarkSurface, type ResolvedTokens, type ThemeMode } from '@shared/theme'
import type { ThemeVariant } from './roles'

export interface ChromeOptions {
  tokens: ResolvedTokens
  variant: ThemeVariant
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

/** Build the `EditorView.theme` extension for the current appearance settings. */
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

      // Gutters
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

      // Brackets and matches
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

      // Panels (search, and whatever later cards add)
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

      // Tooltips and completion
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

      // Indentation markers (@replit/codemirror-indentation-markers).
      //
      // Only the colour variables are set: the package draws each line's
      // markers from a per-line `--indent-markers` gradient stack (sized to the
      // indent depth, with the current block's guide in the active colour), so
      // overriding the `::before` background would discard that layout. They go
      // on the marked line itself so they beat the package's `&light`/`&dark`
      // base-theme values without a specificity contest.
      '& .cm-indent-markers': {
        '--indent-marker-bg-color': hex.stepAlpha('neutral', isDark ? 700 : 300, 0.6),
        '--indent-marker-active-bg-color': hex.stepAlpha('neutral', isDark ? 500 : 400, 0.9)
      },

      // Colourised guides (`editor.guides.indentationColors`). The plugin's
      // per-line gradients become a mask over repeating colour bands, one band
      // per indent level, so each level gets its own colour while keeping the
      // plugin's depth and active-block logic. Only the mask's alpha matters:
      // inactive guides show faintly, the active block's guide at full colour.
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

      // Merge / diff chunks (@codemirror/merge).
      //
      // The package's base theme hardcodes its own reds and greens; these
      // override them with the same green/red the git panel and the chat diff
      // cards use, so "added" reads as one colour across the whole app. Line
      // fills stay low-alpha because a chunk can be hundreds of lines tall —
      // the saturated colour goes on the changed *characters* and the gutter
      // stripe, which are the parts the eye actually needs to land on.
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
       * The deleted-chunk container carries no fill of its own, and this is not
       * a style preference — the package renders one of these for *every* chunk,
       * including a chunk that only adds lines, where it holds nothing but the
       * Accept/Reject buttons. Tinting the container would paint a red strip
       * across an insertion. The red goes on the deleted lines themselves.
       *
       * `position: relative` and the height floor exist for that same empty
       * case: the package puts `.cm-chunkButtons` at `position: absolute` and
       * never positions its parent, so with nothing else in the box the chunk
       * collapses to zero height and the buttons escape to the editor's edge,
       * overlapping the following line and each other. Anchoring them to their
       * own chunk and reserving a row keeps them where they belong and hittable.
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
      // The chunk controls are `UButton`s mounted by `DiffTab` (see
      // `renderMergeControl`), which style themselves — deliberately not
      // `<button>` elements, so the package's own `.cm-deletedChunk button`
      // rule cannot outrank their utility classes. All that is left here is the
      // row holding them, which the package leaves as bare absolute positioning.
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

      // Diagnostics (@codemirror/lint, driven by the LSP client).
      //
      // The package draws its squiggles as a repeating background image in
      // fixed reds and yellows, which reads as a foreign app's warning colour
      // sitting inside ours — and paints over the line highlight besides. A
      // wavy underline in the app's own severity colours is both cheaper and
      // correct in every theme variant, so the image is switched off outright.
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
