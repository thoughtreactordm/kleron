// SVG and mermaid artifacts render with no sandbox, so inline markup is sanitized here first.
// DOMPurify's SVG profile is the allowlist; script, foreignObject and event-handler attributes are
// forbidden on top. Remote references are blocked by the CSP default-src 'self'.

import DOMPurify from 'dompurify'

/**
 * Redundant with DOMPurify's SVG profile, kept explicit so the intent does not depend on a
 * dependency's internal list.
 */
const FORBID_TAGS = ['script', 'foreignobject', 'iframe', 'object', 'embed']
const FORBID_ATTR = ['onload', 'onerror', 'onclick', 'onmouseover', 'onbegin', 'onend', 'onrepeat']

/** XML prolog / doctype — meaningless to an HTML fragment parser, and noise. */
const PROLOG = /^\s*(?:<\?xml[\s\S]*?\?>|<!DOCTYPE[^>]*>)\s*/gi

export interface SanitizedSvg {
  /** Sanitized markup, safe to `v-html`. Empty when nothing survived. */
  markup: string
  /**
   * How many *executable* things were stripped. Surfaced in the panel: an SVG
   * that silently loses part of itself is otherwise a mystery, and a visible
   * count is how the "scripts are stripped" guarantee gets checked by eye.
   */
  removed: number
}

/**
 * DOMPurify's `removed` log also lists harmless drops (the body wrapper, comments, editor sodipodi
 * attributes), so the count is narrowed to what could have executed.
 */
function isDangerous(entry: (typeof DOMPurify.removed)[number]): boolean {
  if ('attribute' in entry) {
    const attr = entry.attribute
    if (!attr) return false
    return /^on/i.test(attr.name) || /javascript:/i.test(attr.value)
  }
  return FORBID_TAGS.includes((entry.element?.nodeName ?? '').toLowerCase())
}

export function sanitizeArtifactSvg(source: string): SanitizedSvg {
  const markup = DOMPurify.sanitize(source.replace(PROLOG, ''), {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS,
    FORBID_ATTR
  })

  // `removed` is reset on every `sanitize()` call, so it describes this run.
  return { markup, removed: DOMPurify.removed.filter(isDangerous).length }
}
