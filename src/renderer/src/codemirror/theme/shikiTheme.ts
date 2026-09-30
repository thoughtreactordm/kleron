/**
 * The same palettes, projected into a TextMate theme for Shiki.
 *
 * Shiki still renders every inline preview outside the editor — chat code
 * blocks, file references, the explorer preview. Previously those mapped the
 * editor's theme id onto the *nearest* bundled Shiki theme, which is a lossy
 * match — which is why a snippet in chat never quite matched the same file open in a
 * tab. Generating the theme from `roles.ts` instead makes them the same colours
 * by construction — one design system, two renderers.
 *
 * The mapping below is the TextMate-scope counterpart of `highlight.ts`'s Lezer
 * tag mapping. The two files are the only places that know about their
 * respective vocabularies; roles are the shared language.
 */

import { resolveRoleColors, type SyntaxRole, type ThemeVariant } from './roles'
import { DEFAULT_THEME_ID, selectTheme, themeHex, type ResolvedTokens } from '@shared/theme'

/** Minimal shape of a raw TextMate theme — what `highlighter.loadTheme` accepts. */
export interface TextMateTheme {
  name: string
  type: 'light' | 'dark'
  colors: Record<string, string>
  settings: {
    scope?: string | string[]
    settings: { foreground?: string; fontStyle?: string }
  }[]
}

/** TextMate scopes per role. */
const ROLE_SCOPES: Record<SyntaxRole, string[]> = {
  comment: ['comment', 'punctuation.definition.comment', 'string.comment'],
  punctuation: [
    'punctuation',
    'punctuation.separator',
    'punctuation.terminator',
    'punctuation.accessor',
    'meta.delimiter'
  ],
  bracket: [
    'punctuation.definition.block',
    'punctuation.definition.parameters',
    'punctuation.section',
    'meta.brace'
  ],

  keyword: [
    'keyword',
    'keyword.control',
    'keyword.operator.new',
    'keyword.operator.expression',
    'storage',
    'storage.type',
    'storage.modifier',
    'variable.language',
    'constant.language'
  ],
  operator: ['keyword.operator', 'punctuation.definition.arrow'],

  function: [
    'entity.name.function',
    'support.function',
    'meta.function-call',
    'meta.function-call.generic',
    'variable.function'
  ],
  variable: ['variable', 'variable.other', 'meta.definition.variable.name'],
  property: [
    'variable.other.property',
    'variable.other.object.property',
    'support.type.property-name',
    'meta.object-literal.key'
  ],
  type: [
    'entity.name.type',
    'entity.name.class',
    'entity.name.namespace',
    'support.type',
    'support.class',
    'entity.other.inherited-class'
  ],

  constant: ['constant', 'constant.other', 'support.constant'],
  number: ['constant.numeric', 'constant.numeric.integer', 'constant.numeric.float'],
  string: ['string', 'string.quoted', 'punctuation.definition.string'],
  escape: ['constant.character.escape', 'constant.character'],
  regexp: ['string.regexp', 'constant.other.character-class'],

  tag: ['entity.name.tag', 'punctuation.definition.tag'],
  attribute: ['entity.other.attribute-name'],
  heading: ['markup.heading', 'entity.name.section'],
  link: ['markup.underline.link', 'string.other.link'],
  quote: ['markup.quote'],

  invalid: ['invalid', 'invalid.illegal'],
  inserted: ['markup.inserted', 'meta.diff.header.to-file'],
  deleted: ['markup.deleted', 'meta.diff.header.from-file']
}

/** Scope table, exposed so tests can check coverage without needing a canvas. */
export const ROLE_SCOPES_FOR_TEST = ROLE_SCOPES

const ITALIC_ROLES: ReadonlySet<SyntaxRole> = new Set(['comment', 'quote'])
const BOLD_ROLES: ReadonlySet<SyntaxRole> = new Set(['heading'])

function fontStyleFor(role: SyntaxRole): string | undefined {
  const styles: string[] = []
  if (ITALIC_ROLES.has(role)) styles.push('italic')
  if (BOLD_ROLES.has(role)) styles.push('bold')
  if (role === 'link') styles.push('underline')
  return styles.length ? styles.join(' ') : undefined
}

function defaultTokens(variant: ThemeVariant): ResolvedTokens {
  return selectTheme({
    themeId: DEFAULT_THEME_ID,
    mode: variant === 'light' ? 'light' : 'dark',
    darkSurface: variant === 'light' || variant === 'dark' ? 'default' : variant
  }).resolved.tokens
}

/** A stable id for a palette + variant, used as the Shiki theme name. */
export function shikiThemeName(paletteId: string, variant: ThemeVariant): string {
  return `kleron-${paletteId}-${variant}`
}

/**
 * Build the TextMate theme for a palette + variant.
 *
 * `tokens` drives the preview background and default text so code blocks sit
 * on the same surface as the editor; it defaults to the default theme for
 * callers that do not have the resolved theme to hand.
 */
export function buildShikiTheme(
  paletteId: string,
  variant: ThemeVariant,
  tokens: ResolvedTokens = defaultTokens(variant)
): TextMateTheme {
  const colors = resolveRoleColors(paletteId, variant)
  const isLight = variant === 'light'
  const hex = themeHex(tokens)
  const background = hex.token('surface.base')
  const foreground = hex.token('text.base')

  return {
    name: shikiThemeName(paletteId, variant),
    type: isLight ? 'light' : 'dark',
    colors: {
      'editor.background': background,
      'editor.foreground': foreground
    },
    settings: [
      // A bare `settings` entry with no scope is the theme's default rule.
      { settings: { foreground } },
      ...(Object.keys(ROLE_SCOPES) as SyntaxRole[]).map((role) => {
        const fontStyle = fontStyleFor(role)
        return {
          scope: ROLE_SCOPES[role],
          settings: {
            foreground: colors[role],
            ...(fontStyle ? { fontStyle } : {})
          }
        }
      })
    ]
  }
}
