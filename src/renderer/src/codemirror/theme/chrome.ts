/**
 * Editor chrome derived from the app's Tailwind palette.
 *
 * This is the "stop looking like VS Code" half of the theme engine: background,
 * gutter, selection, cursor, panels and tooltips all come from the same
 * neutral/primary the rest of the UI uses, so the editor reads as part of Kleron
 * rather than an embedded foreign app.
 *
 * The role mapping started from the previous engine's `buildMatchUIColors` —
 * same shades for the same jobs, so the switch is not also a visual redesign —
 * but it targets CodeMirror's CSS classes instead of that engine's colour
 * tokens, and it adds the light branch the old theme never had.
 *
 * Precedence matches `useThemeSync`/`buildXtermTheme` exactly: **dim wins over
 * OLED.** Getting that wrong is how the editor ends up disagreeing with the
 * terminal sitting next to it.
 */

import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'
import { twHex, twHexAlpha } from '@renderer/utils/cssColor'
import type { ThemeVariant } from './roles'

export interface ChromeOptions {
  neutral: string
  primary: string
  variant: ThemeVariant
}

/** Resolve the appearance settings into the single variant everything keys off. */
export function resolveVariant(
  oledSetting: boolean,
  dimSetting: boolean,
  isLight = false
): ThemeVariant {
  if (isLight) return 'light'
  // Dim takes precedence over OLED — same rule as buildMatchUIColors/buildXtermTheme.
  if (dimSetting) return 'dim'
  if (oledSetting) return 'oled'
  return 'dark'
}

/**
 * Is the app currently rendering in light mode?
 *
 * Reads the `dark` class, because that class *is* the contract: Nuxt UI
 * declares `@variant dark (&:where(.dark, .dark *))` and defines its light
 * token set on `.light, :host, :root`, so an element with no class is light by
 * Nuxt UI's own reckoning — hence the negation rather than a check for
 * `.light`. Everything that can change the mode (`UColorModeSwitch`, VueUse's
 * `useColorMode`, a future in-app setting) expresses itself through it.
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

function buildChromeColors({ neutral, primary, variant }: ChromeOptions): ChromeColors {
  if (variant === 'light') {
    return {
      bg: twHex(neutral, 50),
      fg: twHex(neutral, 900),
      border: twHex(neutral, 300),
      subtle: twHex(neutral, 100),
      muted: twHex(neutral, 500),
      accent: twHex(primary, 600),
      selection: twHexAlpha(primary, 300, 0.45),
      inactiveSelection: twHexAlpha(primary, 300, 0.25),
      lineHighlight: twHexAlpha(neutral, 300, 0.3),
      matchingBracket: twHexAlpha(primary, 400, 0.4),
      searchMatch: twHexAlpha(primary, 400, 0.45),
      searchMatchSelected: twHexAlpha(primary, 500, 0.6),
      gutterFg: twHex(neutral, 400),
      gutterActiveFg: twHex(neutral, 700)
    }
  }

  // Dim takes precedence over OLED.
  const dim = variant === 'dim'
  const oled = variant === 'oled'
  const bg = dim ? twHex(neutral, 950) : oled ? '#000000' : twHex(neutral, 900)
  // Dim and OLED both deepen surface/border one shade.
  const deepen = dim || oled

  return {
    bg,
    fg: twHex(neutral, 100),
    border: deepen ? twHex(neutral, 800) : twHex(neutral, 700),
    subtle: deepen ? twHex(neutral, 900) : twHex(neutral, 800),
    muted: twHex(neutral, 500),
    accent: twHex(primary, 400),
    selection: twHexAlpha(primary, 800, 0.5),
    inactiveSelection: twHexAlpha(primary, 800, 0.3),
    lineHighlight: twHexAlpha(neutral, 800, 0.3),
    matchingBracket: twHexAlpha(primary, 700, 0.3),
    searchMatch: twHexAlpha(primary, 700, 0.4),
    searchMatchSelected: twHexAlpha(primary, 600, 0.55),
    gutterFg: twHex(neutral, 500),
    gutterActiveFg: twHex(neutral, 100)
  }
}

/** Build the `EditorView.theme` extension for the current appearance settings. */
export function buildChromeTheme(options: ChromeOptions): Extension {
  const c = buildChromeColors(options)
  const isDark = options.variant !== 'light'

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
        outline: `1px solid ${twHex('red', isDark ? 400 : 600)}`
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

      // Indentation markers (@replit/codemirror-indentation-markers)
      '& .cm-indent-markers::before': {
        background: `repeating-linear-gradient(to right, ${twHexAlpha(
          options.neutral,
          isDark ? 700 : 300,
          0.6
        )} 0 1px, transparent 1px var(--indent-marker-width))`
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
        backgroundColor: twHexAlpha('red', isDark ? 500 : 400, isDark ? 0.11 : 0.13)
      },
      '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': {
        backgroundColor: twHexAlpha('green', isDark ? 500 : 400, isDark ? 0.11 : 0.13)
      },
      '&.cm-merge-a .cm-changedText': {
        background: twHexAlpha('red', isDark ? 400 : 500, 0.3)
      },
      '&.cm-merge-b .cm-changedText': {
        background: twHexAlpha('green', isDark ? 400 : 500, 0.3)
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
        background: twHexAlpha('red', isDark ? 400 : 500, 0.18)
      },
      // Changed characters inside a deleted line — the part worth reading.
      '.cm-deletedChunk .cm-deletedText': {
        background: twHexAlpha('red', isDark ? 400 : 500, 0.32)
      },
      '.cm-insertedLine': {
        background: twHexAlpha('green', isDark ? 400 : 500, 0.18)
      },
      '.cm-changeGutter': { width: '3px', paddingLeft: '1px' },
      '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': {
        background: twHex('red', isDark ? 400 : 500)
      },
      '&.cm-merge-b .cm-changedLineGutter': {
        background: twHex('green', isDark ? 400 : 500)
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
        textDecoration: `underline wavy ${twHex('red', isDark ? 400 : 500)}`,
        textDecorationSkipInk: 'none'
      },
      '.cm-lintRange-warning': {
        textDecoration: `underline wavy ${twHex('amber', isDark ? 400 : 500)}`,
        textDecorationSkipInk: 'none'
      },
      '.cm-lintRange-info': {
        textDecoration: `underline wavy ${twHex('blue', isDark ? 400 : 500)}`,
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
      '.cm-diagnostic-error': { borderLeftColor: twHex('red', isDark ? 400 : 500) },
      '.cm-diagnostic-warning': { borderLeftColor: twHex('amber', isDark ? 400 : 500) },
      '.cm-diagnostic-info': { borderLeftColor: twHex('blue', isDark ? 400 : 500) },
      '.cm-diagnostic-hint': { borderLeftColor: c.border },
      '.cm-diagnosticSource': { color: c.muted, fontSize: '90%' },
      '.cm-lint-marker-error': { color: twHex('red', isDark ? 400 : 500) },
      '.cm-lint-marker-warning': { color: twHex('amber', isDark ? 400 : 500) },
      '.cm-lint-marker-info': { color: twHex('blue', isDark ? 400 : 500) },

      // Scrollbars — match the app's own chrome rather than the platform default.
      '.cm-scroller::-webkit-scrollbar': { width: '10px', height: '10px' },
      '.cm-scroller::-webkit-scrollbar-track': { background: 'transparent' },
      '.cm-scroller::-webkit-scrollbar-thumb': {
        background: twHexAlpha(options.neutral, isDark ? 600 : 400, 0.35),
        borderRadius: '5px'
      },
      '.cm-scroller::-webkit-scrollbar-thumb:hover': {
        background: twHexAlpha(options.neutral, isDark ? 500 : 500, 0.55)
      }
    },
    { dark: isDark }
  )
}
