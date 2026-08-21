/**
 * Syntax roles → Lezer highlight tags → `HighlightStyle`.
 *
 * This is the only place that knows how Lezer's tag vocabulary maps onto the
 * role families in `roles.ts`. Keeping the mapping here (rather than authoring
 * tag styles per palette) is what lets four palettes share one design system:
 * add a role, and every palette gets it.
 */

import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { tags as t, type Tag } from '@lezer/highlight'
import { resolveRoleColors, type SyntaxRole, type ThemeVariant } from './roles'

/**
 * Tag groups per role. Order matters within `HighlightStyle.define`: later
 * entries win for a tag that appears twice, so the more specific roles are
 * listed after the general ones.
 */
const ROLE_TAGS: Record<SyntaxRole, readonly Tag[]> = {
  comment: [t.comment, t.lineComment, t.blockComment, t.docComment],
  punctuation: [t.punctuation, t.separator, t.derefOperator],
  bracket: [t.bracket, t.paren, t.squareBracket, t.brace, t.angleBracket],

  keyword: [
    t.keyword,
    t.controlKeyword,
    t.definitionKeyword,
    t.moduleKeyword,
    t.operatorKeyword,
    t.modifier,
    t.self,
    t.null,
    t.atom
  ],
  operator: [t.operator, t.compareOperator, t.logicOperator, t.arithmeticOperator],

  function: [t.function(t.variableName), t.function(t.propertyName)],
  // `special(variableName)` is what every legacy stream mode emits as its CM5
  // `variable-2` token — Ruby/Perl instance variables, Lua locals, GDScript's
  // `$Node` paths. It was missing here, so those rendered as unstyled body text.
  variable: [
    t.variableName,
    t.definition(t.variableName),
    t.local(t.variableName),
    t.special(t.variableName)
  ],
  property: [t.propertyName, t.definition(t.propertyName), t.attributeValue],
  type: [t.typeName, t.className, t.namespace, t.definition(t.typeName), t.typeOperator],

  constant: [t.constant(t.variableName), t.standard(t.variableName), t.bool],
  number: [t.number, t.integer, t.float, t.unit],
  string: [t.string, t.special(t.string), t.docString],
  escape: [t.escape, t.character],
  regexp: [t.regexp],

  tag: [t.tagName],
  attribute: [t.attributeName],
  heading: [t.heading, t.heading1, t.heading2, t.heading3, t.heading4, t.heading5, t.heading6],
  link: [t.link, t.url],
  quote: [t.quote],

  invalid: [t.invalid],
  inserted: [t.inserted],
  deleted: [t.deleted]
}

/** Roles that carry a type style beyond colour. */
const ITALIC_ROLES: ReadonlySet<SyntaxRole> = new Set(['comment', 'quote'])
const BOLD_ROLES: ReadonlySet<SyntaxRole> = new Set(['heading'])

const cache = new Map<string, HighlightStyle>()

/** Build (and cache) the `HighlightStyle` for a palette + variant. */
export function highlightStyleFor(paletteId: string, variant: ThemeVariant): HighlightStyle {
  const key = `${paletteId}:${variant}`
  const cached = cache.get(key)
  if (cached) return cached

  const colors = resolveRoleColors(paletteId, variant)
  const specs = Object.entries(ROLE_TAGS).map(([name, tags]) => {
    const role = name as SyntaxRole
    return {
      tag: [...tags],
      color: colors[role],
      ...(ITALIC_ROLES.has(role) ? { fontStyle: 'italic' } : {}),
      ...(BOLD_ROLES.has(role) ? { fontWeight: '600' } : {}),
      ...(role === 'link' ? { textDecoration: 'underline' } : {}),
      ...(role === 'invalid' ? { textDecoration: 'underline wavy' } : {})
    }
  })

  const style = HighlightStyle.define(specs, { themeType: variant === 'light' ? 'light' : 'dark' })
  cache.set(key, style)
  return style
}

/** The syntax-highlighting extension for a palette + variant. */
export function buildHighlightExtension(paletteId: string, variant: ThemeVariant): Extension {
  return syntaxHighlighting(highlightStyleFor(paletteId, variant), { fallback: true })
}
