/**
 * The token catalog — the public surface of the theme layer.
 *
 * Every id here is a name we keep stable, because a user's overrides are keyed
 * by it and a rename silently orphans their work. Adding a token is free;
 * renaming or removing one is a breaking change to somebody's saved theme.
 *
 * The split that makes that commitment affordable is `public: false`. Internal
 * tokens exist for the same reasons any implementation detail does — the bridge
 * needs somewhere to put a derived value — and the editor never shows them, so
 * they carry no promise at all.
 *
 * A descriptor names its kind so exactly one editor control knows how to render
 * each kind, and nothing else in the app switches on a token's type.
 */

import type { RampSteps } from './ramp'

/** What kind of value a token holds, and therefore how it is edited. */
export type TokenKind =
  | 'ramp'
  | 'color'
  | 'length'
  | 'duration'
  | 'easing'
  | 'fontFamily'
  | 'fontWeight'
  | 'fontStyle'
  | 'number'

/**
 * Editor grouping. Ordered as declared — the editor renders groups in this
 * order, so it is the reading order of the whole surface.
 */
export const TOKEN_GROUPS = [
  {
    id: 'color',
    label: 'Color roles',
    help: 'The ramps every surface, border and state is built from.'
  },
  {
    id: 'accent',
    label: 'Accents',
    help: 'The one step of each role that lands on a surface as text or fill.'
  },
  { id: 'surface', label: 'Surfaces', help: 'Backgrounds, from the window through to a popover.' },
  { id: 'text', label: 'Text', help: 'The weights of foreground text, dimmest to brightest.' },
  { id: 'border', label: 'Borders', help: 'Dividers, outlines and control edges.' },
  { id: 'shape', label: 'Shape', help: 'Corner rounding and the space between panels.' },
  { id: 'type', label: 'Type', help: 'Fonts for headings, code and everything else.' },
  {
    id: 'motion',
    label: 'Motion',
    help: 'Transition timing. Clamped to zero when the system asks for reduced motion.'
  }
] as const

export type TokenGroupId = (typeof TOKEN_GROUPS)[number]['id']

export interface TokenDescriptor {
  /** Stable id. The override map is keyed by this. */
  readonly id: string
  /** The CSS custom property it lands on. The bridge owns what reads it. */
  readonly cssVar: string
  readonly kind: TokenKind
  readonly group: TokenGroupId
  readonly label: string
  readonly help: string
  /** Substrings the editor's search matches beyond label and id. */
  readonly keywords: readonly string[]
  readonly order: number
  /** False keeps it out of the editor and out of the stability promise. */
  readonly public: boolean
  /**
   * A token this one takes its value from when neither the theme nor the user
   * sets it, read after overrides — so changing the source moves both.
   */
  readonly follows?: string
}

/** The six semantic colour roles plus the neutral ramp everything greys against. */
export const COLOR_ROLES = [
  {
    id: 'primary',
    label: 'Primary',
    help: 'The accent. Focus rings, primary buttons, the active tab.'
  },
  { id: 'secondary', label: 'Secondary', help: 'The supporting accent.' },
  { id: 'success', label: 'Success', help: 'Passing checks, completed tasks, added lines.' },
  { id: 'info', label: 'Info', help: 'Neutral notices and running agents.' },
  { id: 'warning', label: 'Warning', help: 'Permission prompts, dirty state, paused runs.' },
  { id: 'error', label: 'Error', help: 'Failed runs, removed lines, rejected input.' },
  {
    id: 'neutral',
    label: 'Neutral',
    help: 'Grays. Every surface, border and text weight derives from this ramp.'
  }
] as const

export type ColorRoleId = (typeof COLOR_ROLES)[number]['id']

/**
 * The token ids a resolved theme actually holds for a colour role.
 *
 * A role is stored as one `ramp` token — `color.primary` — but resolves to
 * eleven `color.primary-<step>` entries, because that is the granularity the
 * bridge writes and the contrast checker reads. The editor edits the former;
 * everything downstream sees the latter.
 */
export function rampTokenId(role: ColorRoleId | string, step: string): string {
  return `color.${role}-${step}`
}

function colorRoleDescriptors(): TokenDescriptor[] {
  return COLOR_ROLES.map((role, index) => ({
    id: `color.${role.id}`,
    cssVar: `--kleron-color-${role.id}`,
    kind: 'ramp' as const,
    group: 'color' as const,
    label: role.label,
    help: role.help,
    keywords: ['ramp', 'palette', 'accent', 'colour', 'color', role.id],
    order: (index + 1) * 10,
    public: true
  }))
}

/**
 * The single step of each role that actually lands on a surface.
 *
 * `text-primary` and `bg-primary` do not resolve to a ramp — they resolve to
 * one colour, Nuxt UI's `--ui-primary`, and that colour has to differ between
 * light and dark or it fails contrast in one of them. A mid-ramp amber that
 * reads correctly on a dark surface is around 2:1 on a white one.
 *
 * These exist as their own tokens rather than as a hardcoded step of the ramp
 * so the mapping is visible, checkable and overridable.
 */
function accentDescriptors(): TokenDescriptor[] {
  return COLOR_ROLES.filter((role) => role.id !== 'neutral').map((role, index) => ({
    id: `accent.${role.id}`,
    cssVar: `--kleron-accent-${role.id}`,
    kind: 'color' as const,
    group: 'accent' as const,
    label: role.label,
    help: `${role.label} as it appears on a surface — text, icons and fills.`,
    keywords: ['accent', 'on surface', 'foreground', 'colour', 'color', role.id],
    order: (index + 1) * 10,
    public: true
  }))
}

/**
 * Surface, text and border tokens.
 *
 * These are single colours rather than ramps, and they are exactly the set Nuxt
 * UI's semantic variables consume — `--ui-bg-elevated` and friends. Keeping the
 * public names one-to-one with that set is deliberate: every component already
 * renders against it, so a value written here is visible without anything being
 * rewired. The editor and terminal chrome derive from the same tokens.
 */
const SEMANTIC_COLORS: readonly Omit<TokenDescriptor, 'kind' | 'public'>[] = [
  /*
   * The one surface Nuxt UI has no variable for. It sits behind the panels:
   * the tab strips in both modes, and the gaps between the cards once panel
   * spacing is above zero. A colour rather than a mix of `surface.base`,
   * because the native window chrome needs it as a literal hex.
   */
  {
    id: 'surface.canvas',
    cssVar: '--kleron-surface-canvas',
    group: 'surface',
    label: 'Canvas',
    help: 'Behind the panels — the tab strips, and the gaps between panels when spacing is on.',
    keywords: ['background', 'bg', 'behind', 'gap', 'strip', 'tabs', 'desktop'],
    order: 5
  },
  {
    id: 'surface.base',
    cssVar: '--kleron-surface-base',
    group: 'surface',
    label: 'Window',
    help: 'The base background — panels, the editor and the terminal.',
    keywords: ['background', 'bg', 'body', 'editor', 'terminal'],
    order: 10
  },
  {
    id: 'surface.muted',
    cssVar: '--kleron-surface-muted',
    group: 'surface',
    label: 'Recessed',
    help: 'Table headers and inset wells — a step back from the window.',
    keywords: ['background', 'inset', 'well', 'header'],
    order: 20
  },
  {
    id: 'surface.elevated',
    cssVar: '--kleron-surface-elevated',
    group: 'surface',
    label: 'Raised',
    help: 'Cards, popovers, menus, the chat composer — a step forward from the window.',
    keywords: ['background', 'panel', 'popover', 'card'],
    order: 30
  },
  {
    id: 'surface.accented',
    cssVar: '--kleron-surface-accented',
    group: 'surface',
    label: 'Accented',
    help: 'Hovered rows, pressed controls, the scrollbar thumb.',
    keywords: ['background', 'hover', 'active', 'scrollbar'],
    order: 40
  },
  {
    id: 'surface.inverted',
    cssVar: '--kleron-surface-inverted',
    group: 'surface',
    label: 'Inverted',
    help: 'Tooltips and toasts, which read against the opposite of everything else.',
    keywords: ['background', 'tooltip', 'toast'],
    order: 50
  },

  {
    id: 'text.dimmed',
    cssVar: '--kleron-text-dimmed',
    group: 'text',
    label: 'Dimmed',
    help: 'Placeholders and disabled controls.',
    keywords: ['foreground', 'placeholder', 'disabled'],
    order: 10
  },
  {
    id: 'text.muted',
    cssVar: '--kleron-text-muted',
    group: 'text',
    label: 'Muted',
    help: 'Timestamps, paths and metadata beside a title.',
    keywords: ['foreground', 'secondary', 'subtitle', 'metadata'],
    order: 20
  },
  {
    id: 'text.toned',
    cssVar: '--kleron-text-toned',
    group: 'text',
    label: 'Toned',
    help: 'Help text under a setting, tool-call summaries.',
    keywords: ['foreground', 'help', 'description'],
    order: 30
  },
  {
    id: 'text.base',
    cssVar: '--kleron-text-base',
    group: 'text',
    label: 'Body',
    help: 'Ordinary reading text — chat messages, the wiki, code.',
    keywords: ['foreground', 'default', 'body', 'editor', 'terminal'],
    order: 40
  },
  {
    id: 'text.highlighted',
    cssVar: '--kleron-text-highlighted',
    group: 'text',
    label: 'Highlighted',
    help: 'Headings, panel titles, the selected row.',
    keywords: ['foreground', 'heading', 'title', 'emphasis'],
    order: 50
  },
  {
    id: 'text.inverted',
    cssVar: '--kleron-text-inverted',
    group: 'text',
    label: 'Inverted',
    help: 'Text on an inverted surface.',
    keywords: ['foreground', 'tooltip', 'toast'],
    order: 60
  },

  {
    id: 'border.muted',
    cssVar: '--kleron-border-muted',
    group: 'border',
    label: 'Muted',
    help: 'The quietest dividers.',
    keywords: ['divider', 'rule', 'separator'],
    order: 10
  },
  {
    id: 'border.base',
    cssVar: '--kleron-border-base',
    group: 'border',
    label: 'Default',
    help: 'Panel edges, dock splitters and list separators.',
    keywords: ['divider', 'outline', 'edge', 'splitter'],
    order: 20
  },
  {
    id: 'border.accented',
    cssVar: '--kleron-border-accented',
    group: 'border',
    label: 'Accented',
    help: 'Input outlines and the hovered scrollbar thumb.',
    keywords: ['outline', 'input', 'scrollbar', 'focus'],
    order: 30
  },
  {
    id: 'border.inverted',
    cssVar: '--kleron-border-inverted',
    group: 'border',
    label: 'Inverted',
    help: 'Edges on an inverted surface.',
    keywords: ['outline', 'tooltip'],
    order: 40
  }
]

/**
 * Shape, type and motion.
 *
 * Each of these drives a Tailwind theme variable, which is what lets them be
 * themeable without a component edit: `rounded-lg` compiles to
 * `var(--radius-lg)`, so redefining the radius ladder from one base value
 * re-shapes every rounded thing in the app. The ladders are derived rather than
 * exposed step by step — eight radius tokens would be eight names to keep
 * stable in exchange for control nobody asked for.
 */
const STRUCTURAL: readonly TokenDescriptor[] = [
  {
    id: 'shape.radius',
    cssVar: '--kleron-shape-radius',
    kind: 'length',
    group: 'shape',
    label: 'Corner radius',
    help: 'The base rounding. Every larger radius in the app is a multiple of it.',
    keywords: ['rounded', 'corner', 'square', 'radius'],
    order: 10,
    public: true
  },
  /*
   * The gap between docked panels. Zero is flush, the default; anything above
   * zero is spaced mode, which is derived from this value rather than stored
   * beside it. Only `px` and `rem` mean anything — see `panelGapPx`.
   */
  {
    id: 'shape.panelGap',
    cssVar: '--kleron-shape-panel-gap',
    kind: 'length',
    group: 'shape',
    label: 'Panel spacing',
    help: 'The gap between docked panels, up to 24px. 0 keeps them flush; above that each panel becomes a card on the canvas.',
    keywords: ['gap', 'spacing', 'gutter', 'spaced', 'flush', 'cards', 'padding'],
    order: 20,
    public: true
  },
  /*
   * There is no border-width token, and it is not an oversight.
   *
   * Tailwind compiles `.border` to a literal `border-width: 1px` with no
   * variable behind it — unlike `--radius-*` and `--text-*`, which are exactly
   * why shape and type are themeable at all. A border-width token would appear
   * in the editor, accept a value, and change nothing until every component had
   * its `border` classes rewritten. A control that silently does nothing is
   * worse than an absent one.
   */

  {
    id: 'type.baseSize',
    cssVar: '--kleron-type-base-size',
    kind: 'length',
    group: 'type',
    label: 'Base text size',
    help: 'The size all interface text scales from. The editor and terminal keep their own.',
    keywords: ['font size', 'scale', 'bigger', 'smaller', 'zoom'],
    order: 10,
    public: true
  },

  {
    id: 'motion.duration',
    cssVar: '--kleron-motion-duration',
    kind: 'duration',
    group: 'motion',
    label: 'Transition speed',
    help: 'How long a transition takes. Forced to zero when the system asks for reduced motion.',
    keywords: ['animation', 'transition', 'speed', 'fast', 'slow'],
    order: 10,
    public: true
  },
  {
    id: 'motion.easing',
    cssVar: '--kleron-motion-easing',
    kind: 'easing',
    group: 'motion',
    label: 'Easing',
    help: 'The curve a transition follows.',
    keywords: ['animation', 'curve', 'bezier', 'timing'],
    order: 20,
    public: true
  }
]

/**
 * The three font roles, each with a family, a weight and a slant.
 *
 * `mono` is interface monospace — inline code, paths, ids, `.font-mono`. The
 * editor and terminal keep their own `editor.fontFamily` / `terminal.fontFamily`
 * settings, because a code font is a per-tool ergonomic choice, not a theme's.
 */
export const FONT_ROLES = [
  {
    id: 'heading',
    label: 'Headings',
    help: 'Page and panel titles, section headings, dialog titles.',
    order: 20
  },
  {
    id: 'body',
    label: 'General text',
    help: 'Everything else — chat, settings, lists, menus.',
    order: 30
  },
  {
    id: 'mono',
    label: 'Interface monospace',
    help: 'Inline code, paths and ids. The editor and terminal fonts are set separately.',
    order: 40
  }
] as const

export type FontRoleId = (typeof FONT_ROLES)[number]['id']

function fontDescriptors(): TokenDescriptor[] {
  return FONT_ROLES.flatMap((role) => [
    {
      id: `type.${role.id}.family`,
      cssVar: `--kleron-type-${role.id}-family`,
      kind: 'fontFamily' as const,
      group: 'type' as const,
      label: `${role.label} — font`,
      help: role.help,
      keywords: ['font', 'family', 'typeface', role.id],
      order: role.order,
      public: true
    },
    {
      id: `type.${role.id}.weight`,
      cssVar: `--kleron-type-${role.id}-weight`,
      kind: 'fontWeight' as const,
      group: 'type' as const,
      label: `${role.label} — weight`,
      help: 'How heavy the strokes are.',
      keywords: ['font', 'weight', 'bold', 'light', role.id],
      order: role.order + 1,
      public: true
    },
    {
      id: `type.${role.id}.style`,
      cssVar: `--kleron-type-${role.id}-style`,
      kind: 'fontStyle' as const,
      group: 'type' as const,
      label: `${role.label} — slant`,
      help: 'Upright or italic.',
      keywords: ['font', 'italic', 'oblique', 'slant', role.id],
      order: role.order + 2,
      public: true
    }
  ])
}

/**
 * Chat's own font faces, for message prose (`.chat-markdown`). Family only:
 * weight and slant stay with the interface roles. Each follows its interface
 * role until set, so a theme or override that changes the UI font still
 * reaches chat by default.
 */
const CHAT_FONTS: readonly TokenDescriptor[] = [
  {
    id: 'type.chatHeading.family',
    cssVar: '--kleron-type-chat-heading-family',
    kind: 'fontFamily',
    group: 'type',
    label: 'Chat headings — font',
    help: 'Headings inside chat messages. Follows Headings until set.',
    keywords: ['font', 'family', 'typeface', 'chat', 'message', 'heading'],
    order: 50,
    public: true,
    follows: 'type.heading.family'
  },
  {
    id: 'type.chatBody.family',
    cssVar: '--kleron-type-chat-body-family',
    kind: 'fontFamily',
    group: 'type',
    label: 'Chat text — font',
    help: 'The prose of chat messages. Follows General text until set.',
    keywords: ['font', 'family', 'typeface', 'chat', 'message', 'body', 'prose'],
    order: 51,
    public: true,
    follows: 'type.body.family'
  }
]

/**
 * Every token, public and internal. Order within a group is `order`; group
 * order is `TOKEN_GROUPS`.
 */
export const TOKENS: readonly TokenDescriptor[] = [
  ...colorRoleDescriptors(),
  ...accentDescriptors(),
  ...SEMANTIC_COLORS.map((t) => ({ ...t, kind: 'color' as const, public: true })),
  ...fontDescriptors(),
  ...CHAT_FONTS,
  ...STRUCTURAL
]

const BY_ID = new Map(TOKENS.map((token) => [token.id, token]))

export function findToken(id: string): TokenDescriptor | undefined {
  return BY_ID.get(id)
}

/** The tokens the editor shows, and the only ids promised to stay stable. */
export const PUBLIC_TOKENS: readonly TokenDescriptor[] = TOKENS.filter((t) => t.public)

/**
 * Curated font stacks. The first two ship with the app — Fontsource's
 * self-hosted Nunito Sans and Space Mono, imported in `assets/main.css` — so
 * they render identically on every platform. The rest resolve to something
 * reasonable on macOS, Windows and Linux without shipping a font file: first the
 * platform's own, then a widely-packaged Linux equivalent, then the generic
 * family. The editor's free-text escape hatch exists for the user who has
 * something specific installed.
 */
export const FONT_STACKS = [
  {
    id: 'nunito',
    label: 'Nunito Sans',
    value: '"Nunito Sans Variable", system-ui, -apple-system, "Segoe UI", "Noto Sans", sans-serif'
  },
  {
    id: 'space-mono',
    label: 'Space Mono',
    value: '"Space Mono", ui-monospace, "Cascadia Code", Menlo, "DejaVu Sans Mono", monospace'
  },
  {
    id: 'system',
    label: 'System UI',
    value: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Cantarell, sans-serif'
  },
  {
    id: 'humanist',
    label: 'Humanist sans',
    value: '"Segoe UI", "Open Sans", "Noto Sans", Cantarell, "DejaVu Sans", sans-serif'
  },
  {
    id: 'grotesk',
    label: 'Grotesk',
    value: 'Inter, "Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif'
  },
  {
    id: 'serif',
    label: 'Serif',
    value: 'Georgia, Cambria, "Liberation Serif", "Times New Roman", Times, serif'
  },
  {
    id: 'mono',
    label: 'System monospace',
    value: 'ui-monospace, "Cascadia Code", Menlo, Consolas, "DejaVu Sans Mono", monospace'
  }
] as const

export const FONT_WEIGHTS = [
  { value: '300', label: 'Light' },
  { value: '400', label: 'Regular' },
  { value: '500', label: 'Medium' },
  { value: '600', label: 'Semibold' },
  { value: '700', label: 'Bold' }
] as const

export const FONT_STYLES = [
  { value: 'normal', label: 'Upright' },
  { value: 'italic', label: 'Italic' }
] as const

/**
 * A resolved theme: every token id mapped to its CSS value, with colour roles
 * already expanded to their eleven steps.
 */
export type ResolvedTokens = ReadonlyMap<string, string>

/** What a theme declares. Ramps are specs; everything else is a literal value. */
export interface ThemeTokenValues {
  readonly ramps: Readonly<Record<string, RampSteps>>
  readonly values: Readonly<Record<string, string>>
}
